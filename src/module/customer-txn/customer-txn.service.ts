import { prisma } from "@/lib/prisma";
import { NotFoundError, BadRequestError, ConflictError } from "@/lib/errors";
import type {
  RecordPaymentInput,
  TransactionQueryInput,
} from "./customer-txn.payload.schema";
import {
  LedgerEntryType,
  type PaymentType,
  Prisma,
  RefType,
} from "@/generated/client";
import { businessDayRange } from "@/lib/business-day";
import { writeActivity } from "@/module/activity/activity.service";
import { rupees } from "@/module/activity/activity.summary";
import { pairInvoicePostings } from "./customer-txn.postings";

/** "Cheque" — how a payment came in, as the activity log says it. */
const methodLabel = (method: string | null | undefined) =>
  method ? method.charAt(0) + method.slice(1).toLowerCase() : "Cash";

// =============================================================================
// CONSTANTS
// =============================================================================

const ledgerInclude = {
  createdBy: { select: { id: true, name: true } },
} as const;

// =============================================================================
// GUARDS
// =============================================================================

async function assertCustomerExists(
  tx: Prisma.TransactionClient,
  customerId: number,
) {
  const customer = await tx.customer.findFirst({
    where: { id: customerId, isDeleted: false },
  });
  if (!customer) throw new NotFoundError(`Customer #${customerId} not found`);
  return customer;
}

// A payment can only be reversed once — `voidedEntryId` is @unique, so the
// database enforces it too; this check is what turns that into a clean 409.
async function assertPaymentReversible(
  tx: Prisma.TransactionClient,
  customerId: number,
  paymentId: number,
) {
  const payment = await tx.customerPaymentLedger.findFirst({
    where: {
      id: paymentId,
      customerId,
      entryType: LedgerEntryType.PAYMENT,
    },
    include: { voidedBy: { select: { id: true } } },
  });

  if (!payment)
    throw new NotFoundError(`Payment #${paymentId} not found for this customer`);

  if (payment.voidedBy.length > 0)
    throw new ConflictError(`Payment #${paymentId} is already reversed`);

  return payment;
}

type PaidInvoice = {
  module: "commercialSale" | "arbSale" | "domSale";
  id: number;
  trNo: string | null;
};

/**
 * The invoice a payment stands on, so that reversing it can bring the invoice's
 * paid amount down too. Two payments are refused:
 *
 * - one its invoice no longer stands on. Editing or deleting an invoice takes
 *   its payment back and, on an edit, posts a new one; reversing the old row as
 *   well would charge the customer for it a second time.
 * - one that fits two invoices. The ledger calls a commercial and an ARB
 *   invoice with the same number the same thing. A charge from before
 *   2026-12-31 does not say which it was, and if the amounts agree as well
 *   there is no telling. Never guess with money: the paid amount can be
 *   corrected on the right invoice instead.
 */
async function assertInvoiceOfPayment(
  tx: Prisma.TransactionClient,
  payment: {
    id: number;
    customerId: number;
    refId: number;
    paymentMethod: PaymentType | null;
  },
): Promise<PaidInvoice> {
  const { customerId, refId } = payment;
  const rows = await tx.customerPaymentLedger.findMany({
    where: { customerId, refId, refType: RefType.INVOICE },
    orderBy: { id: "asc" },
  });
  const { standing } = pairInvoicePostings(
    rows.map((row) => ({ ...row, amount: Number(row.amount) })),
  );
  const posting = standing.find((p) => p.paymentId === payment.id);
  if (!posting)
    throw new ConflictError(
      "This payment was already taken back when its invoice was edited or deleted",
    );

  const where = {
    id: refId,
    customerId,
    isDeleted: false,
    totalAmount: posting.total,
    paidAmount: posting.paid,
    // Not recorded on payments from before 2026-11-18
    ...(payment.paymentMethod && { paymentType: payment.paymentMethod }),
  };
  const select = { id: true, trNo: true } as const;
  const [commercial, arb, domestic] = await Promise.all([
    tx.commercialSale.findFirst({ where, select }),
    tx.arbSale.findFirst({ where, select }),
    // Only those from when a domestic sale still had a customer
    tx.domSale.findFirst({ where, select }),
  ]);
  const { source } = posting;
  const matches: PaidInvoice[] = [
    ...(commercial && (!source || source === "COM") ? [{ module: "commercialSale" as const, ...commercial }] : []),
    ...(arb && (!source || source === "ARB") ? [{ module: "arbSale" as const, ...arb }] : []),
    ...(domestic && (!source || source === "DomSale") ? [{ module: "domSale" as const, ...domestic }] : []),
  ];

  if (matches.length !== 1)
    throw new ConflictError(
      "Cannot tell which invoice this payment is on. Change the paid amount on the invoice instead.",
    );
  return matches[0];
}

// =============================================================================
// PURE HELPERS
// =============================================================================

function reversalNote(paymentId: number): string {
  return `Reversal — payment #${paymentId}`;
}

// =============================================================================
// WRITE HELPERS
// =============================================================================

/**
 * The invoice is no longer paid. An edit or delete takes back `total − paid`
 * as the invoice has it, so leaving the reversed payment there would leave the
 * customer owing it after the invoice was gone.
 */
async function clearInvoicePaid(
  tx: Prisma.TransactionClient,
  invoice: PaidInvoice,
  userId: number,
) {
  const args = {
    where: { id: invoice.id },
    data: { paidAmount: 0, updatedById: userId },
  };
  if (invoice.module === "commercialSale") await tx.commercialSale.update(args);
  else if (invoice.module === "arbSale") await tx.arbSale.update(args);
  else await tx.domSale.update(args);
}

// =============================================================================
// SUMMARY — pending amount + pending cylinders
// The primary "where does this customer stand" endpoint.
// =============================================================================

export async function getCustomerSummary(customerId: number) {
  await assertCustomerExists(prisma, customerId);

  const [balance, cylinderLedgers] = await Promise.all([
    prisma.customerBalance.findUnique({ where: { customerId } }),
    prisma.customerCylinderLedger.findMany({
      where: { customerId },
      include: { product: true },
      orderBy: { product: { name: "asc" } },
    }),
  ]);

  return {
    pendingAmount: balance?.pendingAmount ?? 0,
    // Only surface products where cylinders are actually outstanding
    pendingCylinders: cylinderLedgers.filter((l) => l.pendingCylinder > 0),
    // Include zero-balance products separately for full visibility
    allCylinderLedgers: cylinderLedgers,
  };
}

export type CustomerTxnSummaryResponse = Awaited<
  ReturnType<typeof getCustomerSummary>
>;

// =============================================================================
// LIST — paginated CustomerPaymentLedger history
// =============================================================================

export async function getCustomerTransactions(
  customerId: number,
  query: TransactionQueryInput,
) {
  await assertCustomerExists(prisma, customerId);

  const { entryType, from, to, page, limit } = query;
  const skip = (page - 1) * limit;

  const where = {
    customerId,
    ...(entryType && { entryType }),
    ...((from || to) && {
      // Whole India days — see businessDayRange
      createdAt: businessDayRange(from, to),
    }),
  };

  const [data, total] = await prisma.$transaction([
    prisma.customerPaymentLedger.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
      include: ledgerInclude,
    }),
    prisma.customerPaymentLedger.count({ where }),
  ]);

  return {
    data,
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}

// =============================================================================
// RECORD PAYMENT
// A standalone payment — cash walked in, not tied to any one invoice.
// =============================================================================

export async function recordPayment(
  customerId: number,
  input: RecordPaymentInput,
  userId: number,
) {
  return prisma.$transaction(async (tx) => {
    const customer = await assertCustomerExists(tx, customerId);

    const balance = await tx.customerBalance.findUnique({
      where: { customerId },
    });

    if (!balance) throw new BadRequestError("Customer has no balance record");

    // 1. Append PAYMENT entry to the ledger (negative = reduces what is owed)
    const ledgerEntry = await tx.customerPaymentLedger.create({
      data: {
        customerId,
        entryType: LedgerEntryType.PAYMENT,
        amount: -input.amount,
        refType: RefType.MANUAL,
        refId: customerId, // self-reference for standalone payments
        // Validated but thrown away until 2026-11-18
        paymentMethod: input.paymentMethod,
        notes: input.notes ?? null,
        createdById: userId,
      },
      include: ledgerInclude,
    });

    // 2. Decrement balance cache
    const updated = await tx.customerBalance.update({
      where: { customerId },
      data: { pendingAmount: { decrement: input.amount } },
    });

    await writeActivity(tx, {
      actorId: userId,
      action: "CREATE",
      module: "CUSTOMER_PAYMENT",
      entityId: ledgerEntry.id,
      reference: customer.name,
      summary: `${rupees(input.amount)} by ${methodLabel(input.paymentMethod)}`,
    });

    return { ledgerEntry, pendingAmount: updated.pendingAmount };
  });
}

// =============================================================================
// REVERSE PAYMENT
// Payments are never deleted — an ADJUSTMENT row puts the money back. One made
// on an invoice also comes off that invoice, so the two keep agreeing.
// =============================================================================

export async function reversePayment(
  customerId: number,
  paymentId: number,
  userId: number,
) {
  return prisma.$transaction(async (tx) => {
    const customer = await assertCustomerExists(tx, customerId);

    // Waits for an edit of the invoice already under way, so the payment is
    // checked against the version that edit leaves behind
    await tx.$queryRaw`
      SELECT id FROM customer_balances WHERE customer_id = ${customerId} FOR UPDATE`;
    const payment = await assertPaymentReversible(tx, customerId, paymentId);
    const invoice =
      payment.refType === RefType.INVOICE
        ? await assertInvoiceOfPayment(tx, payment)
        : null;

    // Original PAYMENT rows are negative — the reversal is its exact opposite.
    const reversalAmount = -Number(payment.amount);

    const ledgerEntry = await tx.customerPaymentLedger.create({
      data: {
        customerId,
        entryType: LedgerEntryType.ADJUSTMENT,
        amount: reversalAmount,
        refType: payment.refType,
        refId: payment.refId,
        voidedEntryId: paymentId,
        notes: reversalNote(paymentId),
        createdById: userId,
      },
      include: ledgerInclude,
    });

    const updated = await tx.customerBalance.update({
      where: { customerId },
      data: { pendingAmount: { increment: reversalAmount } },
    });

    if (invoice) await clearInvoicePaid(tx, invoice, userId);

    await writeActivity(tx, {
      actorId: userId,
      action: "DELETE",
      module: "CUSTOMER_PAYMENT",
      entityId: paymentId,
      reference: customer.name,
      summary: `Reversed ${rupees(reversalAmount)} payment${invoice ? ` on ${invoice.trNo ?? `invoice #${invoice.id}`}` : ""}`,
    });

    return { ledgerEntry, pendingAmount: updated.pendingAmount };
  });
}
