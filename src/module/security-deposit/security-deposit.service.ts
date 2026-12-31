import { prisma } from "@/lib/prisma";
import {
  CommercialSaleType,
  DepositSettlement,
  LedgerEntryType,
  Prisma,
  RefType,
  SecurityDepositSource,
  TxnType,
} from "@/generated/client";
import { PaymentType } from "@/generated/enums";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/errors";
import { businessDayKey, businessDayRange } from "@/lib/business-day";
import { writeActivity } from "@/module/activity/activity.service";
import { describeFields, rupees } from "@/module/activity/activity.summary";
import { assertIsFieldStaff } from "@/module/dom-sale/dom-sale.field-staff";
import type {
  CreateRefundInput,
  DepositsHeldQuery,
  RefundQuery,
} from "./security-deposit.payload.schema";
import { suggestedRefund, takesDeposit } from "./security-deposit.rules";
import {
  refundInclude,
  type RefundWithRelations,
} from "./security-deposit.serializer";

// A Full sale takes a security deposit for the cylinder the customer keeps. It
// is typed on the sale line and saved there (`securityDeposit`), by the sale
// services. This module answers what is still held, and gives it back.
//
// What is held is never stored: it is the deposits on live sales less the
// refunds that stand, so an edited or deleted sale, or a reversed refund, can
// never leave a stale count behind.

// =============================================================================
// CONSTANTS
// =============================================================================

const SETTLEMENT_LABEL: Record<DepositSettlement, string> = {
  CASH: "cash",
  CHEQUE: "cheque",
  DUES: "taken off what they owe",
};

/** What the activity log calls a refund. */
const refundReference = (refund: { id: number; refundNo: string | null }) =>
  refund.refundNo ?? `Deposit refund #${refund.id}`;

// =============================================================================
// INTERNAL TYPES
// =============================================================================

/**
 * Whose deposits: one customer's, or — a domestic round names no customer —
 * everything taken on domestic sales.
 */
export type DepositOwner =
  | { source: typeof SecurityDepositSource.COMMERCIAL; customerId: number }
  | { source: typeof SecurityDepositSource.DOMESTIC };

type DepositPosition = {
  productId: number;
  collectedQty: number;
  collectedAmount: number;
  /** The most taken for one cylinder. */
  highestDeposit: number;
  refundedQty: number;
  refundedAmount: number;
};

type CollectedRow = {
  product_id: number;
  quantity: number;
  amount: Prisma.Decimal;
  highest: Prisma.Decimal;
};

// =============================================================================
// PURE HELPERS
// =============================================================================

const round2 = (value: number) => Math.round(value * 100) / 100;

function generateRefundNo(refundId: number): string {
  const date = businessDayKey(new Date()).replace(/-/g, "");
  return `SDR-${date}-${String(refundId).padStart(5, "0")}`;
}

/** Cash and cheque hand money over; taking it off the dues does not. */
export function paidWith(settlement: DepositSettlement): PaymentType | null {
  if (settlement === DepositSettlement.CASH) return PaymentType.CASH;
  if (settlement === DepositSettlement.CHEQUE) return PaymentType.CHEQUE;
  return null;
}

/**
 * Refunds that still stand, optionally one person's. A domestic refund is the
 * field staff member's who handed it over; a commercial one is whoever's
 * recorded it, like a payment taken on a customer's account.
 */
export function standingRefundsWhere(
  staffId?: number,
): Prisma.SecurityDepositRefundWhereInput {
  return {
    reversedAt: null,
    ...(staffId !== undefined && {
      OR: [
        { source: SecurityDepositSource.DOMESTIC, fieldStaffId: staffId },
        { source: SecurityDepositSource.COMMERCIAL, createdById: staffId },
      ],
    }),
  };
}

/** The products a sale took a deposit on — the ones changing it can affect. */
function depositProductIds(
  items: readonly {
    productId: number | null;
    saleType: CommercialSaleType;
    securityDeposit: Prisma.Decimal | null;
  }[],
): number[] {
  return [
    ...new Set(
      items.flatMap((item) =>
        item.productId !== null &&
        takesDeposit(item.saleType) &&
        Number(item.securityDeposit ?? 0) > 0
          ? [item.productId]
          : [],
      ),
    ),
  ];
}

// =============================================================================
// READ HELPERS
// =============================================================================

/**
 * What was collected and given back per product. Summed in the database: the
 * domestic figure covers every Full line the agency ever sold.
 */
async function depositPositions(
  tx: Prisma.TransactionClient,
  owner: DepositOwner,
  productIds?: number[],
): Promise<DepositPosition[]> {
  const ofProducts = productIds
    ? Prisma.sql`AND i.product_id IN (${Prisma.join(productIds)})`
    : Prisma.empty;

  const sums = Prisma.sql`
    i.product_id,
    SUM(i.quantity)::int AS quantity,
    SUM(i.quantity * i.security_deposit) AS amount,
    MAX(i.security_deposit) AS highest`;

  const collected =
    owner.source === SecurityDepositSource.COMMERCIAL
      ? await tx.$queryRaw<CollectedRow[]>`
          SELECT ${sums}
          FROM commercial_sale_items i
          JOIN commercial_sales s ON s.id = i.commercial_sale_id
          WHERE s.is_deleted = false
            AND s.customer_id = ${owner.customerId}
            AND i.sale_type = 'SALE'
            AND i.security_deposit > 0
            AND i.product_id IS NOT NULL
            ${ofProducts}
          GROUP BY i.product_id`
      : await tx.$queryRaw<CollectedRow[]>`
          SELECT ${sums}
          FROM dom_sale_items i
          JOIN dom_sales s ON s.id = i.dom_sale_id
          WHERE s.is_deleted = false
            AND i.sale_type = 'SALE'
            AND i.security_deposit > 0
            ${ofProducts}
          GROUP BY i.product_id`;

  const refunded = await tx.securityDepositRefund.groupBy({
    by: ["productId"],
    where: {
      source: owner.source,
      reversedAt: null,
      ...(owner.source === SecurityDepositSource.COMMERCIAL && {
        customerId: owner.customerId,
      }),
      ...(productIds && { productId: { in: productIds } }),
    },
    _sum: { quantity: true, amount: true },
  });

  const positions = new Map<number, DepositPosition>();
  const positionOf = (productId: number) => {
    const position = positions.get(productId) ?? {
      productId,
      collectedQty: 0,
      collectedAmount: 0,
      highestDeposit: 0,
      refundedQty: 0,
      refundedAmount: 0,
    };
    positions.set(productId, position);
    return position;
  };

  for (const row of collected)
    Object.assign(positionOf(row.product_id), {
      collectedQty: row.quantity,
      collectedAmount: round2(Number(row.amount)),
      highestDeposit: Number(row.highest),
    });
  // A product with refunds but nothing collected any more still counts: that
  // is exactly the position `assertDepositsCoverRefunds` has to refuse
  for (const row of refunded)
    Object.assign(positionOf(row.productId), {
      refundedQty: row._sum.quantity ?? 0,
      refundedAmount: round2(Number(row._sum.amount ?? 0)),
    });

  return [...positions.values()];
}

/**
 * Deposits still held, per cylinder size: how many cylinders and how much
 * money. Sizes with no cylinder left to return are left out, even if some of
 * the money was kept when they came back.
 */
export async function getDepositsHeld(
  tx: Prisma.TransactionClient,
  owner: DepositOwner,
) {
  const held = (await depositPositions(tx, owner)).filter(
    (p) => p.collectedQty - p.refundedQty > 0,
  );

  const products = await tx.product.findMany({
    where: { id: { in: held.map((p) => p.productId) } },
    select: { id: true, name: true },
  });
  const nameOf = new Map(products.map((p) => [p.id, p.name]));

  return held
    .map((p) => {
      const quantity = p.collectedQty - p.refundedQty;
      const amount = round2(p.collectedAmount - p.refundedAmount);
      return {
        productId: p.productId,
        productName: nameOf.get(p.productId) ?? `Product #${p.productId}`,
        quantity,
        amount,
        /** What the refund dialog offers per cylinder. */
        suggestedUnit: suggestedRefund({
          quantity,
          amount,
          highestDeposit: p.highestDeposit,
        }),
      };
    })
    .sort((a, b) => a.productName.localeCompare(b.productName));
}

// =============================================================================
// GUARDS
// =============================================================================

async function assertCustomerExists(
  tx: Prisma.TransactionClient,
  customerId: number,
) {
  const customer = await tx.customer.findFirst({
    where: { id: customerId, isDeleted: false },
    select: { id: true, name: true },
  });
  if (!customer) throw new NotFoundError(`Customer #${customerId} not found`);
  return customer;
}

/**
 * A deposit is only taken where the cylinder stays with the customer. Refused
 * rather than dropped: whoever typed it believes they collected that money.
 */
export function assertDepositOnFullOnly(
  items: readonly { saleType: CommercialSaleType; securityDeposit?: number }[],
) {
  const wrong = items.some(
    (item) => !takesDeposit(item.saleType) && (item.securityDeposit ?? 0) > 0,
  );
  if (wrong)
    throw new BadRequestError(
      "A security deposit is only taken on a Full line",
    );
}

/** Refuses giving back more cylinders, or more money, than is held. */
async function assertDepositHeld(
  tx: Prisma.TransactionClient,
  owner: DepositOwner,
  refund: { productId: number; quantity: number; amount: number },
) {
  const [position] = await depositPositions(tx, owner, [refund.productId]);
  const heldQty = position ? position.collectedQty - position.refundedQty : 0;
  const heldAmount = position
    ? round2(position.collectedAmount - position.refundedAmount)
    : 0;

  if (heldQty <= 0)
    throw new ConflictError("No security deposit is held for this cylinder");

  if (refund.quantity > heldQty)
    throw new ConflictError(
      `Cannot refund ${refund.quantity} — a deposit is held for ${heldQty}`,
    );

  if (refund.amount > heldAmount)
    throw new ConflictError(
      `Cannot refund ${rupees(refund.amount)} — only ${rupees(heldAmount)} is held`,
    );

  return { heldQty, heldAmount };
}

/**
 * After a sale has been edited or deleted, the deposits still on live sales
 * must cover what has already been given back. Called by both sale services at
 * the end of the change, once the sale is as it will be saved, with the lines
 * it had before — only those can have lost a deposit.
 */
export async function assertDepositsCoverRefunds(
  tx: Prisma.TransactionClient,
  owner: DepositOwner,
  previousItems: Parameters<typeof depositProductIds>[0],
) {
  const productIds = depositProductIds(previousItems);
  if (productIds.length === 0) return;

  const short = (await depositPositions(tx, owner, productIds)).some(
    (p) =>
      p.refundedQty > p.collectedQty || p.refundedAmount > p.collectedAmount,
  );

  if (short)
    throw new ConflictError(
      "Cannot change this sale: its deposit has already been refunded. Reverse the refund first.",
    );
}

/**
 * The empties the refund brought in must still be there to take back out — the
 * vendor may have refilled them since.
 */
async function assertEmptiesStillHeld(
  tx: Prisma.TransactionClient,
  productId: number,
  quantity: number,
) {
  const godown = await tx.godownInventory.findUnique({ where: { productId } });
  const emptyQty = godown?.emptyQty ?? 0;
  if (emptyQty < quantity)
    throw new ConflictError(
      `Cannot reverse this refund — the godown has ${emptyQty} of these empties left, and ${quantity} came back with it`,
    );
}

// =============================================================================
// WRITE HELPERS
// =============================================================================

/**
 * Makes refunds and sale changes that touch the same deposits wait for each
 * other, so two refunds at once cannot both see the same deposit as held.
 *
 * The godown row is locked first, then the balance, because that is the order
 * the sale services write them in; the other way round, a refund and a sale
 * edit could each hold what the other is waiting for. Every later read in the
 * transaction sees whatever the one before it committed.
 */
async function lockDeposits(
  tx: Prisma.TransactionClient,
  productId: number,
  customerId: number | null,
) {
  const godown = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM godown_inventory WHERE product_id = ${productId} FOR UPDATE`;
  if (godown.length === 0)
    throw new NotFoundError(`Cylinder #${productId} not found in the godown`);

  if (customerId !== null)
    await tx.$queryRaw`
      SELECT id FROM customer_balances WHERE customer_id = ${customerId} FOR UPDATE`;
}

/** The returned cylinder arrives in the godown as an empty. */
async function writeCylinderReturn(
  tx: Prisma.TransactionClient,
  refund: { id: number; refundNo: string | null; productId: number; quantity: number },
) {
  await tx.cylinderTransaction.create({
    data: {
      productId: refund.productId,
      txnType: TxnType.CYLINDER_RETURN,
      filledDelta: 0,
      emptyDelta: refund.quantity,
      refType: RefType.DEPOSIT_REFUND,
      refId: refund.id,
      notes: `Full cylinder returned — ${refund.refundNo}`,
    },
  });

  await tx.godownInventory.update({
    where: { productId: refund.productId },
    data: { emptyQty: { increment: refund.quantity } },
  });
}

/**
 * The customer's side. The deposit comes off what they owe; if it was handed
 * over in cash or by cheque, a second row puts it back, because the money has
 * been given to them — so only a refund against dues moves the balance.
 */
async function writeRefundLedger(
  tx: Prisma.TransactionClient,
  customerId: number,
  refund: { id: number; refundNo: string | null },
  amount: number,
  settlement: DepositSettlement,
  userId: number,
) {
  const paymentMethod = paidWith(settlement);
  const row = {
    customerId,
    refType: RefType.DEPOSIT_REFUND,
    refId: refund.id,
    notes: `Security deposit refund — ${refund.refundNo}`,
    createdById: userId,
  };

  await tx.customerPaymentLedger.create({
    data: { ...row, entryType: LedgerEntryType.DEPOSIT_REFUND, amount: -amount },
  });

  if (paymentMethod) {
    await tx.customerPaymentLedger.create({
      data: {
        ...row,
        entryType: LedgerEntryType.REFUND_PAID,
        amount,
        paymentMethod,
      },
    });
    return;
  }

  await tx.customerBalance.update({
    where: { customerId },
    data: { pendingAmount: { decrement: amount } },
  });
}

/** Undoes the empties the refund brought in, voiding its own ledger row. */
async function reverseCylinderReturn(
  tx: Prisma.TransactionClient,
  refund: RefundWithRelations,
) {
  const originals = await tx.cylinderTransaction.findMany({
    where: {
      refType: RefType.DEPOSIT_REFUND,
      refId: refund.id,
      voidedTxnId: null,
      voidedBy: { none: {} },
    },
  });

  for (const txn of originals) {
    await tx.cylinderTransaction.create({
      data: {
        productId: txn.productId,
        txnType: txn.txnType,
        filledDelta: -txn.filledDelta,
        emptyDelta: -txn.emptyDelta,
        refType: RefType.DEPOSIT_REFUND,
        refId: refund.id,
        voidedTxnId: txn.id,
        notes: `Reversal — ${refund.refundNo}`,
      },
    });

    await tx.godownInventory.update({
      where: { productId: txn.productId },
      data: { emptyQty: { increment: -txn.emptyDelta } },
    });
  }
}

/** Each ledger row of the refund again with its sign flipped. */
async function reverseRefundLedger(
  tx: Prisma.TransactionClient,
  refund: RefundWithRelations,
  customerId: number,
  userId: number,
) {
  const originals = await tx.customerPaymentLedger.findMany({
    where: {
      refType: RefType.DEPOSIT_REFUND,
      refId: refund.id,
      voidedEntryId: null,
      voidedBy: { none: {} },
    },
    orderBy: { id: "asc" },
  });

  let change = 0;
  for (const entry of originals) {
    const amount = -Number(entry.amount);
    change += amount;
    await tx.customerPaymentLedger.create({
      data: {
        customerId,
        entryType: entry.entryType,
        amount,
        refType: RefType.DEPOSIT_REFUND,
        refId: refund.id,
        voidedEntryId: entry.id,
        paymentMethod: entry.paymentMethod,
        notes: `Reversal — ${refund.refundNo}`,
        createdById: userId,
      },
    });
  }

  change = round2(change);
  if (change !== 0)
    await tx.customerBalance.update({
      where: { customerId },
      data: { pendingAmount: { increment: change } },
    });
}

// =============================================================================
// CREATE
// =============================================================================

export async function createRefund(input: CreateRefundInput, userId: number) {
  const { productId, quantity, unitAmount, settlement, notes } = input;
  const amount = round2(quantity * unitAmount);

  return prisma.$transaction(async (tx) => {
    // 1. Whose deposit it is, or who gave it back
    const customer =
      input.source === SecurityDepositSource.COMMERCIAL
        ? await assertCustomerExists(tx, input.customerId)
        : null;
    const fieldStaff =
      input.source === SecurityDepositSource.DOMESTIC
        ? await assertIsFieldStaff(tx, input.fieldStaffId)
        : null;
    const owner: DepositOwner = customer
      ? { source: SecurityDepositSource.COMMERCIAL, customerId: customer.id }
      : { source: SecurityDepositSource.DOMESTIC };

    // 2. One refund at a time, then: is that much held?
    await lockDeposits(tx, productId, customer?.id ?? null);
    await assertDepositHeld(tx, owner, { productId, quantity, amount });

    // 3. The refund, and its number now that it has an id
    const { id } = await tx.securityDepositRefund.create({
      data: {
        source: input.source,
        customerId: customer?.id ?? null,
        fieldStaffId: fieldStaff?.id ?? null,
        productId,
        quantity,
        unitAmount,
        amount,
        settlement,
        notes: notes ?? null,
        createdById: userId,
      },
      select: { id: true },
    });
    const refund = await tx.securityDepositRefund.update({
      where: { id },
      data: { refundNo: generateRefundNo(id) },
      include: refundInclude,
    });

    // 4. The empty comes into the godown
    await writeCylinderReturn(tx, refund);

    // 5. Commercial: the customer's account. A domestic round has none.
    if (customer)
      await writeRefundLedger(tx, customer.id, refund, amount, settlement, userId);

    await writeActivity(tx, {
      actorId: userId,
      action: "CREATE",
      module: "SECURITY_DEPOSIT",
      entityId: refund.id,
      reference: refundReference(refund),
      summary: describeFields([
        ["Customer", customer?.name],
        ["Field staff", fieldStaff ? fieldStaff.name || fieldStaff.username : null],
        ["Returned", `${quantity} × ${refund.product.name}`],
        ["Refunded", `${rupees(amount)} (${SETTLEMENT_LABEL[settlement]})`],
        ["Notes", notes],
      ]),
    });

    return refund;
  });
}

// =============================================================================
// LIST
// =============================================================================

export async function getHeldDeposits(query: DepositsHeldQuery) {
  if (query.source === SecurityDepositSource.DOMESTIC)
    return getDepositsHeld(prisma, { source: query.source });

  // The query schema has already insisted on a customer
  const customer = await assertCustomerExists(prisma, query.customerId!);
  return getDepositsHeld(prisma, {
    source: query.source,
    customerId: customer.id,
  });
}

/** Refunds, newest first — reversed ones included, marked as such. */
export async function getRefunds(query: RefundQuery) {
  const { source, customerId, from, to, page, limit } = query;

  const where: Prisma.SecurityDepositRefundWhereInput = {
    ...(source && { source }),
    ...(customerId && { customerId }),
    // Whole India days — see businessDayRange
    ...((from || to) && { createdAt: businessDayRange(from, to) }),
  };

  const [data, total] = await prisma.$transaction([
    prisma.securityDepositRefund.findMany({
      where,
      include: refundInclude,
      orderBy: { id: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.securityDepositRefund.count({ where }),
  ]);

  return {
    data,
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}

// =============================================================================
// REVERSE
// A refund is never deleted: reversing it puts the deposit, the money and the
// empty back where they were, and both sides stay on their ledgers.
// =============================================================================

export async function reverseRefund(id: number, userId: number) {
  return prisma.$transaction(async (tx) => {
    const found = await tx.securityDepositRefund.findUnique({
      where: { id },
      select: { productId: true, customerId: true },
    });
    if (!found) throw new NotFoundError(`Deposit refund #${id} not found`);

    // Read again behind the lock: two people may press Reverse at once
    await lockDeposits(tx, found.productId, found.customerId);
    const refund = await tx.securityDepositRefund.findUniqueOrThrow({
      where: { id },
      include: refundInclude,
    });

    if (refund.reversedAt)
      throw new ConflictError(`${refundReference(refund)} is already reversed`);
    // The deposit would be held for somebody who is no longer there
    if (refund.customerId !== null)
      await assertCustomerExists(tx, refund.customerId);
    await assertEmptiesStillHeld(tx, refund.productId, refund.quantity);

    await reverseCylinderReturn(tx, refund);
    if (refund.customerId !== null)
      await reverseRefundLedger(tx, refund, refund.customerId, userId);

    const reversed = await tx.securityDepositRefund.update({
      where: { id },
      data: { reversedAt: new Date(), reversedById: userId },
      include: refundInclude,
    });

    await writeActivity(tx, {
      actorId: userId,
      action: "DELETE",
      module: "SECURITY_DEPOSIT",
      entityId: id,
      reference: refundReference(refund),
      summary: describeFields([
        ["Customer", refund.customer?.name],
        [
          "Field staff",
          refund.fieldStaff
            ? refund.fieldStaff.name || refund.fieldStaff.username
            : null,
        ],
        [
          "Reversed",
          `${rupees(refund.amount)} refund of ${refund.quantity} × ${refund.product.name}`,
        ],
      ]),
    });

    return reversed;
  });
}
