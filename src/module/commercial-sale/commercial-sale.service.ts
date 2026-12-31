import { prisma } from "@/lib/prisma";
import {
  CommercialSaleType,
  LedgerEntryType,
  PaymentType,
  Prisma,
  RefType,
  SecurityDepositSource,
  TxnType,
} from "@/generated/client";
import {
  NotFoundError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
} from "@/lib/errors";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import type {
  CommercialSaleQuery,
  CreateCommercialSaleInput,
  CylinderReturnInput,
  UpdateCommercialSaleInput,
} from "./commercial-sale.payload.schema";
import { businessDayKey, calendarDayRange } from "@/lib/business-day";
import { writeActivity } from "@/module/activity/activity.service";
import { chargeNote } from "@/module/customer-txn/customer-txn.postings";
import {
  depositTotal,
  takesDeposit,
} from "@/module/security-deposit/security-deposit.rules";
import {
  assertDepositOnFullOnly,
  assertDepositsCoverRefunds,
} from "@/module/security-deposit/security-deposit.service";
import {
  count,
  describeChanges,
  describeFields,
  rupees,
} from "@/module/activity/activity.summary";

// =============================================================================
// CONSTANTS
// =============================================================================

const commercialSaleInclude = {
  customer: true,
  items: {
    include: {
      product: true,
      stock: true,
    },
  },
  returns: { include: { product: true } },
  fieldStaff: { select: { id: true, name: true, username: true } },
} as const;

// What the activity log calls an invoice, its field staff and its money
const commercialSaleReference = (sale: { id: number; trNo: string | null }) =>
  sale.trNo || `Commercial sale #${sale.id}`;
const fieldStaffName = (sale: {
  fieldStaff: { name: string | null; username: string } | null;
}) => sale.fieldStaff?.name || sale.fieldStaff?.username || null;
const emptiesIn = (sale: { returns: { quantity: number }[] }) =>
  sale.returns.reduce((sum, r) => sum + r.quantity, 0);

/**
 * Who can be named as the field staff on a commercial invoice: an active user
 * allowed to make one. Shared by the guard and the dropdown, so the form never
 * offers someone the server would refuse. A system role holds every
 * permission without a row for it, so it is matched on the flag.
 */
const fieldStaffWhere = {
  isActive: true,
  isDeleted: false,
  userRoles: {
    some: {
      role: {
        OR: [
          { isSystem: true },
          {
            rolePermissions: {
              some: {
                permission: { code: PERMISSIONS.COMMERCIAL_SALE_CREATE },
              },
            },
          },
        ],
      },
    },
  },
} satisfies Prisma.UserWhereInput;

// =============================================================================
// INTERNAL TYPES
// =============================================================================

/**
 * Who is recording the invoice. A bare user id is someone recording their own
 * round — the shape every caller had before field staff were named.
 */
export type CommercialSaleRecorder =
  | number
  | { userId: number; permissions: Permission[]; isOwner?: boolean };

type StockInfo = { productId: number; batchNo: string; quantity: number };

type ProductQty = { productId: number; quantity: number };

/**
 * What an invoice comes to. `totalAmount` is the gas; the security deposit is
 * owed as well, but is never a sale — so it travels beside it, never inside.
 */
type InvoiceMoney = {
  totalAmount: number;
  depositAmount: number;
  paidAmount: number;
};

type OriginalSaleItem = {
  id: number;
  stockId: number | null;
  productId: number | null;
  saleType: CommercialSaleType;
  quantity: number;
  cylindersDispatched: number;
  cylindersReturned: number;
};

// =============================================================================
// PURE HELPERS
// =============================================================================

// Each line carries its own unit discount (pre-filled from the customer,
// changeable per product): it sells for quantity × (salePrice − unitDiscount).
// The invoice's discount is the sum over its lines.
function lineAmounts(item: CreateCommercialSaleInput["items"][number]) {
  const gross = Math.round(item.quantity * item.salePrice * 100) / 100;
  const discount =
    Math.round(item.quantity * (item.unitDiscount ?? 0) * 100) / 100;
  return { gross, discount, net: Math.round((gross - discount) * 100) / 100 };
}

function computeTotals(items: CreateCommercialSaleInput["items"]): {
  subtotal: number;
  discount: number;
  /** Gas only, net of discount. */
  totalAmount: number;
  /** Security deposits on the Full lines. No discount applies to them. */
  depositAmount: number;
} {
  const lines = items.map(lineAmounts);
  const subtotal = lines.reduce((sum, l) => sum + l.gross, 0);
  const discount = Math.round(lines.reduce((sum, l) => sum + l.discount, 0) * 100) / 100;
  return {
    subtotal,
    discount,
    totalAmount: Math.round((subtotal - discount) * 100) / 100,
    depositAmount: depositTotal(items),
  };
}

const moneyOf = (sale: {
  totalAmount: Prisma.Decimal | null;
  depositAmount: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
}): InvoiceMoney => ({
  totalAmount: Number(sale.totalAmount ?? 0),
  depositAmount: Number(sale.depositAmount),
  paidAmount: Number(sale.paidAmount),
});

function generateTrNo(saleId: number): string {
  const date = businessDayKey(new Date()).replace(/-/g, "");
  return `COM-${date}-${String(saleId).padStart(5, "0")}`;
}

// Groups requested quantities per product, resolving productId from the stock map.
function resolveProductQtys(
  items: CreateCommercialSaleInput["items"],
  stockMap: Map<number, StockInfo>,
  filter?: (item: CreateCommercialSaleInput["items"][number]) => boolean,
): ProductQty[] {
  const qtyByProduct = items
    .filter((item) => filter?.(item) ?? true)
    .reduce<Record<number, number>>((acc, item) => {
      const productId = stockMap.get(item.stockId)!.productId;
      acc[productId] = (acc[productId] ?? 0) + item.quantity;
      return acc;
    }, {});

  return Object.entries(qtyByProduct).map(([productId, quantity]) => ({
    productId: Number(productId),
    quantity,
  }));
}

// =============================================================================
// GUARDS
// =============================================================================

// A unit discount larger than the line's price would sell it below nothing.
function assertUnitDiscountsFit(items: CreateCommercialSaleInput["items"]) {
  for (const item of items) {
    const unitDiscount = item.unitDiscount ?? 0;
    if (unitDiscount > item.salePrice)
      throw new BadRequestError(
        `Unit discount ₹${unitDiscount.toFixed(2)} is more than the line's price of ₹${item.salePrice.toFixed(2)}`,
      );
  }
}

function recorderId(recorder: CommercialSaleRecorder): number {
  return typeof recorder === "number" ? recorder : recorder.userId;
}

function canRecordForOthers(recorder: CommercialSaleRecorder): boolean {
  if (typeof recorder === "number") return false;
  return (
    !!recorder.isOwner ||
    recorder.permissions.includes(PERMISSIONS.COMMERCIAL_SALE_RECORD_FOR_OTHERS)
  );
}

/**
 * The field staff an invoice is recorded against. Someone allowed to record
 * for others names one (themselves when they name nobody); everyone else is
 * recorded as themselves, and naming somebody else is refused rather than
 * quietly overridden — a field staff member must not book a round under a
 * colleague's name. `fallback` is who an edit keeps when nobody is named.
 */
async function resolveFieldStaff(
  tx: Prisma.TransactionClient,
  recorder: CommercialSaleRecorder,
  requested: number | undefined,
  fallback?: number | null,
): Promise<number> {
  const self = recorderId(recorder);

  if (!canRecordForOthers(recorder)) {
    if (requested !== undefined && requested !== self)
      throw new ForbiddenError(
        "You can only record commercial invoices you made yourself",
      );
    return fallback ?? self;
  }

  const staffId = requested ?? fallback ?? self;
  if (staffId !== self) await assertIsFieldStaff(tx, staffId);
  return staffId;
}

async function assertIsFieldStaff(
  tx: Prisma.TransactionClient,
  userId: number,
) {
  const user = await tx.user.findFirst({
    where: { id: userId, ...fieldStaffWhere },
    select: { id: true, name: true },
  });
  if (!user)
    throw new BadRequestError(
      "That user cannot make commercial sales — pick an active field staff member",
    );
  return user;
}

async function assertCommercialSaleExists(
  tx: Prisma.TransactionClient,
  id: number,
) {
  const sale = await tx.commercialSale.findFirst({
    where: { id, isDeleted: false },
    include: commercialSaleInclude,
  });
  if (!sale) throw new NotFoundError(`Commercial sale #${id} not found`);
  return sale;
}

// Validates each stock batch has enough qty and returns a stockMap
async function assertAndFetchStocks(
  tx: Prisma.TransactionClient,
  items: CreateCommercialSaleInput["items"],
): Promise<Map<number, StockInfo>> {
  const qtyByStock = items.reduce<Record<number, number>>((acc, item) => {
    acc[item.stockId] = (acc[item.stockId] ?? 0) + item.quantity;
    return acc;
  }, {});

  const stockMap = new Map<number, StockInfo>();

  for (const [stockId, requestedQty] of Object.entries(qtyByStock)) {
    const stock = await tx.stock.findFirst({
      where: { id: Number(stockId), isDeleted: false },
    });

    if (!stock || !stock.productId) {
      throw new NotFoundError(`Stock batch #${stockId} not found`);
    }

    if (stock.quantity < requestedQty) {
      throw new ConflictError(
        `Insufficient quantity in batch "${stock.batchNo}"`,
        {
          stockId: Number(stockId),
          batchNo: stock.batchNo,
          available: stock.quantity,
          requested: requestedQty,
        },
      );
    }

    stockMap.set(Number(stockId), {
      productId: stock.productId,
      batchNo: stock.batchNo,
      quantity: stock.quantity,
    });
  }

  return stockMap;
}

// COMMERCIAL products are cylinders — the godown must physically hold them.
async function assertGodownHasFilled(
  tx: Prisma.TransactionClient,
  productQtys: ProductQty[],
) {
  for (const { productId, quantity } of productQtys) {
    const inv = await tx.godownInventory.findUnique({ where: { productId } });

    if (!inv || inv.filledQty < quantity) {
      throw new BadRequestError("Insufficient filled cylinders in godown", {
        productId,
        available: inv?.filledQty ?? 0,
        requested: quantity,
      });
    }
  }
}

// Corrections cannot reason about a partially returned rental — the return is a
// separate event with its own ledger rows. Force the user to correct the return
// first (or post a fresh invoice) instead of silently rewriting custody history.
function assertNoReturnsRecorded(items: OriginalSaleItem[]) {
  const returned = items.some((item) => item.cylindersReturned > 0);

  if (returned)
    throw new ConflictError(
      "Cannot edit an invoice that already has cylinder returns recorded",
    );
}

// A rental invoice cannot be deleted while the customer still holds cylinders.
function assertNoOutstandingCylinders(items: OriginalSaleItem[]) {
  const outstanding = items.some(
    (item) =>
      item.saleType === CommercialSaleType.RENT &&
      item.cylindersReturned < item.cylindersDispatched,
  );

  if (outstanding)
    throw new ConflictError(
      "Cannot delete — cylinders from this invoice are still with the customer",
    );
}

/**
 * What the customer holds right now, per product, before this invoice touches
 * anything. Collected cylinders are checked against this rather than against
 * the post-dispatch figure: cylinders delivered full on this visit cannot be
 * the ones handed back on the same visit.
 */
async function fetchCustomerHoldings(
  tx: Prisma.TransactionClient,
  customerId: number,
): Promise<Map<number, number>> {
  const ledgers = await tx.customerCylinderLedger.findMany({
    where: { customerId },
    select: { productId: true, pendingCylinder: true },
  });

  return new Map(ledgers.map((l) => [l.productId, l.pendingCylinder]));
}

async function assertCustomerHoldsCylinders(
  tx: Prisma.TransactionClient,
  customerId: number,
  returns: ProductQty[],
) {
  if (returns.length === 0) return;

  const held = await fetchCustomerHoldings(tx, customerId);

  for (const { productId, quantity } of returns) {
    const holding = held.get(productId) ?? 0;

    if (quantity > holding) {
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { name: true },
      });

      throw new ConflictError(
        `Cannot collect ${quantity} × ${product?.name ?? `product #${productId}`} — the customer holds ${holding}`,
        { productId, holding, quantity },
      );
    }
  }
}

/**
 * After an edit has been reversed and reposted, nobody may hold a negative
 * count. It happens when this invoice's rentals were since collected on a
 * *later* invoice — those collections never touch this invoice's lines — and
 * the edit then rents out fewer, or moves the invoice to another customer.
 * Checked on the final position, so an edit that leaves the rentals as they
 * were (a price, a note) still goes through.
 */
async function assertCustodyNotNegative(
  tx: Prisma.TransactionClient,
  customerId: number,
  productIds: number[],
) {
  if (productIds.length === 0) return;

  const held = await fetchCustomerHoldings(tx, customerId);

  for (const productId of new Set(productIds)) {
    const holding = held.get(productId) ?? 0;
    if (holding >= 0) continue;

    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { name: true },
    });
    throw new ConflictError(
      `Cannot change this invoice — ${product?.name ?? `product #${productId}`} it rented out ${holding === -1 ? "has" : "have"} since been collected on a later invoice. Correct that invoice first.`,
      { customerId, productId, holding },
    );
  }
}

// =============================================================================
// WRITE HELPERS
// =============================================================================

// Creates CommercialSaleItems, decrements Stock.quantity, appends CylinderTransactions
async function writeSaleItems(
  tx: Prisma.TransactionClient,
  commercialSaleId: number,
  items: CreateCommercialSaleInput["items"],
  stockMap: Map<number, StockInfo>,
) {
  // 1. Item rows — productId derived from stock, not trusted from client.
  //    RENT lines dispatch cylinders; SALE and REFILL lines track none.
  await tx.commercialSaleItem.createMany({
    data: items.map((item) => ({
      commercialSaleId,
      stockId: item.stockId,
      productId: stockMap.get(item.stockId)!.productId,
      saleType: item.saleType,
      quantity: item.quantity,
      salePrice: item.salePrice,
      unitDiscount: item.unitDiscount ?? null,
      netTotal: lineAmounts(item).net,
      securityDeposit: takesDeposit(item.saleType)
        ? (item.securityDeposit ?? null)
        : null,
      cylindersDispatched:
        item.saleType === CommercialSaleType.RENT ? item.quantity : 0,
      cylindersReturned: 0,
    })),
  });

  // 2. Decrement Stock.quantity — grouped by stockId
  const qtyByStock = items.reduce<Record<number, number>>((acc, item) => {
    acc[item.stockId] = (acc[item.stockId] ?? 0) + item.quantity;
    return acc;
  }, {});

  for (const [stockId, qty] of Object.entries(qtyByStock)) {
    await tx.stock.update({
      where: { id: Number(stockId) },
      data: { quantity: { decrement: qty } },
    });
  }

  // 3. CylinderTransaction — RENT_DELIVERY for rentals, SALE_OUT for sales,
  //    REFILL for a swap. All three leave the godown as filled cylinders; a
  //    refill also brings the customer's empty back, on the same row.
  const rentQtys = resolveProductQtys(
    items,
    stockMap,
    (item) => item.saleType === CommercialSaleType.RENT,
  );
  const saleQtys = resolveProductQtys(
    items,
    stockMap,
    (item) => item.saleType === CommercialSaleType.SALE,
  );
  const refillQtys = resolveProductQtys(
    items,
    stockMap,
    (item) => item.saleType === CommercialSaleType.REFILL,
  );

  await tx.cylinderTransaction.createMany({
    data: [
      ...rentQtys.map((row) => ({ ...row, txnType: TxnType.RENT_DELIVERY })),
      ...saleQtys.map((row) => ({ ...row, txnType: TxnType.SALE_OUT })),
      ...refillQtys.map((row) => ({ ...row, txnType: TxnType.REFILL })),
    ].map(({ productId, quantity, txnType }) => ({
      productId,
      txnType,
      filledDelta: -quantity,
      emptyDelta: txnType === TxnType.REFILL ? quantity : 0,
      refType: RefType.COMMERCIAL_SALE,
      refId: commercialSaleId,
      notes: `CommercialSale #${commercialSaleId}`,
    })),
  });

  return { rentQtys, saleQtys, refillQtys };
}

// Updates GodownInventory.filledQty by direction (+1 restore, -1 deduct)
async function applyGodownDelta(
  tx: Prisma.TransactionClient,
  productQtys: ProductQty[],
  direction: 1 | -1,
) {
  for (const { productId, quantity } of productQtys) {
    await tx.godownInventory.update({
      where: { productId },
      data: { filledQty: { increment: direction * quantity } },
    });
  }
}

// A refill swaps: the customer's empty lands in the godown as the filled one
// leaves (the filled half is in applyGodownDelta with everything else).
async function applyGodownRefillEmpties(
  tx: Prisma.TransactionClient,
  refillQtys: ProductQty[],
) {
  for (const { productId, quantity } of refillQtys) {
    await tx.godownInventory.update({
      where: { productId },
      data: { emptyQty: { increment: quantity } },
    });
  }
}

// Tracks how many cylinders the customer currently holds, per product.
// Only RENT lines move this cache — an outright SALE expects nothing back.
async function applyCustomerCylinderDelta(
  tx: Prisma.TransactionClient,
  customerId: number,
  productQtys: ProductQty[],
  direction: 1 | -1,
) {
  for (const { productId, quantity } of productQtys) {
    await tx.customerCylinderLedger.upsert({
      where: { productId_customerId: { productId, customerId } },
      update: { pendingCylinder: { increment: direction * quantity } },
      create: {
        customerId,
        productId,
        pendingCylinder: direction === 1 ? quantity : 0,
      },
    });
  }
}

/**
 * Cylinders collected from the customer while this invoice was written.
 *
 * Four effects, exactly like the per-invoice return flow: a record on the
 * invoice, a row on the append-only cylinder ledger, empties into the godown,
 * and the customer's custody comes down.
 */
async function writeRecordedReturns(
  tx: Prisma.TransactionClient,
  commercialSaleId: number,
  customerId: number,
  returns: ProductQty[],
) {
  for (const { productId, quantity } of returns) {
    await tx.commercialSaleReturn.create({
      data: { commercialSaleId, productId, quantity },
    });

    await tx.cylinderTransaction.create({
      data: {
        productId,
        txnType: TxnType.CYLINDER_RETURN,
        filledDelta: 0,
        emptyDelta: quantity,
        refType: RefType.COMMERCIAL_SALE,
        refId: commercialSaleId,
        notes: `Cylinders collected — COM #${commercialSaleId}`,
      },
    });

    // The godown row may not exist yet for a product never held there
    await tx.godownInventory.upsert({
      where: { productId },
      update: { emptyQty: { increment: quantity } },
      create: { productId, filledQty: 0, emptyQty: quantity },
    });

    await tx.customerCylinderLedger.update({
      where: { productId_customerId: { productId, customerId } },
      data: { pendingCylinder: { decrement: quantity } },
    });
  }
}

/**
 * Undo the custody half of the collections on this invoice.
 *
 * The godown and ledger halves are already handled by
 * `reverseCylinderTransactions`, which voids every cylinder row the invoice
 * wrote — collections included. Only the customer's holding needs restoring
 * here, and the records themselves removed so a repost does not double them.
 */
async function reverseRecordedReturns(
  tx: Prisma.TransactionClient,
  commercialSaleId: number,
  customerId: number,
) {
  const recorded = await tx.commercialSaleReturn.findMany({
    where: { commercialSaleId },
  });

  for (const { productId, quantity } of recorded) {
    await tx.customerCylinderLedger.update({
      where: { productId_customerId: { productId, customerId } },
      data: { pendingCylinder: { increment: quantity } },
    });
  }

  await tx.commercialSaleReturn.deleteMany({ where: { commercialSaleId } });
}

// Restores Stock.quantity when reversing a sale (update or delete)
async function restoreStockQuantities(
  tx: Prisma.TransactionClient,
  saleItems: OriginalSaleItem[],
) {
  const qtyByStock = saleItems.reduce<Record<number, number>>((acc, item) => {
    if (!item.stockId) return acc;
    acc[item.stockId] = (acc[item.stockId] ?? 0) + item.quantity;
    return acc;
  }, {});

  for (const [stockId, qty] of Object.entries(qtyByStock)) {
    await tx.stock.update({
      where: { id: Number(stockId) },
      data: { quantity: { increment: qty } },
    });
  }
}

// Appends SALE_CHARGE + optional DEPOSIT + optional PAYMENT to
// CustomerPaymentLedger, updates CustomerBalance. The deposit is a row of its
// own: the reports read SALE_CHARGE as sales, and a deposit is not one.
async function applyCustomerLedger(
  tx: Prisma.TransactionClient,
  customerId: number,
  commercialSaleId: number,
  { totalAmount, depositAmount, paidAmount }: InvoiceMoney,
  userId: number,
  paymentMethod: PaymentType,
) {
  await tx.customerPaymentLedger.create({
    data: {
      customerId,
      entryType: LedgerEntryType.SALE_CHARGE,
      amount: totalAmount,
      refType: RefType.INVOICE,
      refId: commercialSaleId,
      // Commercial and ARB share these numbers: say which this is
      notes: chargeNote("COM", commercialSaleId),
      createdById: userId,
    },
  });

  if (depositAmount > 0) {
    await tx.customerPaymentLedger.create({
      data: {
        customerId,
        entryType: LedgerEntryType.DEPOSIT,
        amount: depositAmount,
        refType: RefType.INVOICE,
        refId: commercialSaleId,
        createdById: userId,
      },
    });
  }

  if (paidAmount > 0) {
    await tx.customerPaymentLedger.create({
      data: {
        customerId,
        entryType: LedgerEntryType.PAYMENT,
        amount: -paidAmount,
        refType: RefType.INVOICE,
        refId: commercialSaleId,
        // Cash or cheque, so the customer report can say how it came in
        paymentMethod,
        createdById: userId,
      },
    });
  }

  const netCharge =
    Math.round((totalAmount + depositAmount - paidAmount) * 100) / 100;
  await tx.customerBalance.upsert({
    where: { customerId },
    update: { pendingAmount: { increment: netCharge } },
    create: { customerId, pendingAmount: netCharge },
  });
}

// Appends an ADJUSTMENT reversal row for the gas and the payment, and a
// negative DEPOSIT row for the deposit; decrements CustomerBalance by both
async function reverseCustomerLedger(
  tx: Prisma.TransactionClient,
  customerId: number,
  commercialSaleId: number,
  { totalAmount, depositAmount, paidAmount }: InvoiceMoney,
  userId: number,
) {
  const netCharge = Math.round((totalAmount - paidAmount) * 100) / 100;

  await tx.customerPaymentLedger.create({
    data: {
      customerId,
      entryType: LedgerEntryType.ADJUSTMENT,
      amount: -netCharge,
      refType: RefType.INVOICE,
      refId: commercialSaleId,
      notes: `Reversal — COM #${commercialSaleId}`,
      createdById: userId,
    },
  });

  if (depositAmount > 0) {
    await tx.customerPaymentLedger.create({
      data: {
        customerId,
        entryType: LedgerEntryType.DEPOSIT,
        amount: -depositAmount,
        refType: RefType.INVOICE,
        refId: commercialSaleId,
        notes: `Reversal — COM #${commercialSaleId}`,
        createdById: userId,
      },
    });
  }

  await tx.customerBalance.update({
    where: { customerId },
    data: {
      pendingAmount: {
        decrement: Math.round((netCharge + depositAmount) * 100) / 100,
      },
    },
  });
}

// Voids every active CylinderTransaction of this invoice and undoes the exact
// godown movement each row caused — dispatches and returns alike. Keyed on
// COMMERCIAL_SALE, never a shared "INVOICE": a domestic sale can carry the same
// number, and its rows are not ours to void.
async function reverseCylinderTransactions(
  tx: Prisma.TransactionClient,
  commercialSaleId: number,
  note: string,
) {
  const originalTxns = await tx.cylinderTransaction.findMany({
    where: {
      refType: RefType.COMMERCIAL_SALE,
      refId: commercialSaleId,
      voidedTxnId: null,
      voidedBy: { none: {} },
    },
  });

  for (const txn of originalTxns) {
    await tx.cylinderTransaction.create({
      data: {
        productId: txn.productId,
        txnType: txn.txnType,
        filledDelta: -txn.filledDelta,
        emptyDelta: -txn.emptyDelta,
        refType: RefType.COMMERCIAL_SALE,
        refId: commercialSaleId,
        voidedTxnId: txn.id,
        notes: note,
      },
    });

    await tx.godownInventory.update({
      where: { productId: txn.productId },
      data: {
        filledQty: { increment: -txn.filledDelta },
        emptyQty: { increment: -txn.emptyDelta },
      },
    });
  }
}

// Net cylinders still held by the customer from these items, grouped per product.
function outstandingCylinderQtys(items: OriginalSaleItem[]): ProductQty[] {
  const qtyByProduct = items.reduce<Record<number, number>>((acc, item) => {
    if (item.saleType !== CommercialSaleType.RENT || !item.productId) return acc;
    const held = item.cylindersDispatched - item.cylindersReturned;
    if (held === 0) return acc;
    acc[item.productId] = (acc[item.productId] ?? 0) + held;
    return acc;
  }, {});

  return Object.entries(qtyByProduct).map(([productId, quantity]) => ({
    productId: Number(productId),
    quantity,
  }));
}

// =============================================================================
// CREATE
// =============================================================================

export async function createCommercialSale(
  input: CreateCommercialSaleInput,
  recorder: CommercialSaleRecorder,
) {
  const userId = recorderId(recorder);
  const {
    items,
    returns,
    customerId,
    paidAmount,
    fieldStaffId: requestedStaff,
    ...header
  } = input;
  // No cap on paidAmount: a customer may pay part of this invoice now, or more
  // than it comes to — the excess settles what they already owed (the ledger
  // records the payment in full; see applyCustomerLedger).
  assertUnitDiscountsFit(items);
  assertDepositOnFullOnly(items);
  const { totalAmount, discount, depositAmount } = computeTotals(items);

  return prisma.$transaction(async (tx) => {
    // 0. Collected cylinders must be ones the customer already held — checked
    //    before anything is dispatched on this invoice.
    await assertCustomerHoldsCylinders(tx, customerId, returns);

    // 1. Validate stock batches + build stockMap { stockId → { productId, … } }
    const stockMap = await assertAndFetchStocks(tx, items);

    // 2. Guard: the godown physically holds these filled cylinders
    const productQtys = resolveProductQtys(items, stockMap);
    await assertGodownHasFilled(tx, productQtys);

    // 3. Create sale header — against the field staff whose round it was
    const fieldStaffId = await resolveFieldStaff(tx, recorder, requestedStaff);
    const sale = await tx.commercialSale.create({
      data: {
        ...header,
        customerId,
        fieldStaffId,
        totalAmount,
        depositAmount,
        paidAmount,
        discount: discount > 0 ? discount : null,
        createdById: userId,
        updatedById: userId,
      },
    });

    // 4. Set trNo now that we have the sale id
    await tx.commercialSale.update({
      where: { id: sale.id },
      data: { trNo: generateTrNo(sale.id) },
    });

    // 5. Items + Stock.quantity-- + CylinderTransactions
    const { rentQtys, refillQtys } = await writeSaleItems(
      tx,
      sale.id,
      items,
      stockMap,
    );

    // 6. Godown cache — filled cylinders left the godown; refill empties came in
    await applyGodownDelta(tx, productQtys, -1);
    await applyGodownRefillEmpties(tx, refillQtys);

    // 7. Customer cylinder custody — RENT lines only
    await applyCustomerCylinderDelta(tx, customerId, rentQtys, 1);

    // 7b. Cylinders collected on this visit come off the customer's custody
    await writeRecordedReturns(tx, sale.id, customerId, returns);

    // 8. Customer money ledger + balance
    await applyCustomerLedger(
      tx,
      customerId,
      sale.id,
      { totalAmount, depositAmount, paidAmount },
      userId,
      header.paymentType,
    );

    const created = await tx.commercialSale.findUniqueOrThrow({
      where: { id: sale.id },
      include: commercialSaleInclude,
    });

    const collected = emptiesIn(created);
    await writeActivity(tx, {
      actorId: userId,
      action: "CREATE",
      module: "COMMERCIAL_SALE",
      entityId: created.id,
      reference: commercialSaleReference(created),
      summary: describeFields([
        ["Customer", created.customer?.name],
        ["Field staff", fieldStaffName(created)],
        ["Total", rupees(created.totalAmount)],
        ["Deposit", depositAmount > 0 ? rupees(depositAmount) : null],
        ["Paid", rupees(created.paidAmount)],
        ["Items", created.items.length ? count(created.items.length, "line") : null],
        ["Empties in", collected || null],
      ]),
    });

    return created;
  });
}

/** The people the office can record an invoice for — the form's dropdown. */
export async function getFieldStaff() {
  return prisma.user.findMany({
    where: fieldStaffWhere,
    select: { id: true, name: true, username: true },
    orderBy: [{ name: "asc" }, { username: "asc" }],
  });
}

// =============================================================================
// LIST
// =============================================================================

export async function getCommercialSales(query: CommercialSaleQuery) {
  const { customerId, from, to, page, limit } = query;
  const skip = (page - 1) * limit;

  const where = {
    isDeleted: false,
    ...(customerId && { customerId }),
    ...((from || to) && {
      // A date-only column — see calendarDayRange
      invoiceDate: calendarDayRange(from, to),
    }),
  };

  const [data, total] = await prisma.$transaction([
    prisma.commercialSale.findMany({
      where,
      skip,
      take: limit,
      orderBy: { invoiceDate: "desc" },
      include: commercialSaleInclude,
    }),
    prisma.commercialSale.count({ where }),
  ]);

  return {
    data,
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}

// =============================================================================
// SINGLE
// =============================================================================

export async function getCommercialSaleById(id: number) {
  const sale = await prisma.commercialSale.findFirst({
    where: { id, isDeleted: false },
    include: commercialSaleInclude,
  });
  if (!sale) throw new NotFoundError(`Commercial sale #${id} not found`);
  return sale;
}

// =============================================================================
// UPDATE
// Strategy: reverse everything from the original invoice, then repost with new
// data. The CommercialSale row keeps its original id and trNo.
// =============================================================================

export async function updateCommercialSale(
  id: number,
  input: UpdateCommercialSaleInput,
  recorder: CommercialSaleRecorder,
) {
  const userId = recorderId(recorder);
  const {
    items,
    returns,
    customerId,
    paidAmount,
    fieldStaffId: requestedStaff,
    ...header
  } = input;
  // No cap on paidAmount: a customer may pay part of this invoice now, or more
  // than it comes to — the excess settles what they already owed (the ledger
  // records the payment in full; see applyCustomerLedger).
  assertUnitDiscountsFit(items);
  assertDepositOnFullOnly(items);
  const { totalAmount, discount, depositAmount } = computeTotals(items);

  return prisma.$transaction(async (tx) => {
    const original = await assertCommercialSaleExists(tx, id);

    // A return recorded against a *line* is its own later event — that invoice
    // cannot be rewritten. Cylinders collected on the invoice itself are part
    // of it, and are reversed and reposted like everything else below.
    assertNoReturnsRecorded(original.items);

    // Whose round it was — kept as it was unless someone allowed to names another
    const fieldStaffId = await resolveFieldStaff(
      tx,
      recorder,
      requestedStaff,
      original.fieldStaffId ?? original.createdById,
    );

    // ── REVERSE PHASE ────────────────────────────────────────────────────────

    // 1. Void cylinder ledger rows and undo their godown movement
    await reverseCylinderTransactions(tx, id, `Reversal — COM #${id} update`);

    // 2. Restore Stock.quantity from original items
    await restoreStockQuantities(tx, original.items);

    // 3. Give back the customer's cylinder custody
    await applyCustomerCylinderDelta(
      tx,
      original.customerId!,
      outstandingCylinderQtys(original.items),
      -1,
    );

    // 3b. Put back whatever this invoice collected, so the repost starts level
    await reverseRecordedReturns(tx, id, original.customerId!);

    // 4. Reverse customer money ledger
    await reverseCustomerLedger(
      tx,
      original.customerId!,
      id,
      moneyOf(original),
      userId,
    );

    // 5. Delete original sale items (child rows, no independent ledger value)
    await tx.commercialSaleItem.deleteMany({ where: { commercialSaleId: id } });

    // ── REPOST PHASE ─────────────────────────────────────────────────────────

    // 6. Validate new stock batches + godown availability. Holdings are read
    //    after the reversal above, so they reflect the pre-invoice position.
    await assertCustomerHoldsCylinders(tx, customerId, returns);
    const stockMap = await assertAndFetchStocks(tx, items);
    const productQtys = resolveProductQtys(items, stockMap);
    await assertGodownHasFilled(tx, productQtys);

    // 7. Write corrected items + Stock.quantity-- + CylinderTransactions
    const { rentQtys, refillQtys } = await writeSaleItems(
      tx,
      id,
      items,
      stockMap,
    );

    // 8. Apply new godown delta
    await applyGodownDelta(tx, productQtys, -1);
    await applyGodownRefillEmpties(tx, refillQtys);

    // 9. Apply new cylinder custody + money ledger
    await applyCustomerCylinderDelta(tx, customerId, rentQtys, 1);
    await writeRecordedReturns(tx, id, customerId, returns);
    await applyCustomerLedger(
      tx,
      customerId,
      id,
      { totalAmount, depositAmount, paidAmount },
      userId,
      header.paymentType,
    );

    // 9b. Nobody may end up holding a negative count
    const touched = outstandingCylinderQtys(original.items).map((q) => q.productId);
    await assertCustodyNotNegative(tx, original.customerId!, touched);
    if (customerId !== original.customerId)
      await assertCustodyNotNegative(
        tx,
        customerId,
        [...rentQtys, ...returns].map((q) => q.productId),
      );

    // 10. Update sale header in place (keeps original id and trNo)
    const updated = await tx.commercialSale.update({
      where: { id },
      data: {
        ...header,
        customerId,
        totalAmount,
        depositAmount,
        paidAmount,
        discount: discount > 0 ? discount : null,
        // The rate now lives on the lines; clear the invoice-level one an
        // invoice of 2026-11-27 carried, so the two can never disagree
        unitDiscount: null,
        fieldStaffId,
        updatedById: userId,
      },
      include: commercialSaleInclude,
    });

    // 11. A deposit already refunded cannot be edited off its sale. Only the
    //     customer it was charged to can come up short; a new one only gains.
    await assertDepositsCoverRefunds(
      tx,
      {
        source: SecurityDepositSource.COMMERCIAL,
        customerId: original.customerId!,
      },
      original.items,
    );

    await writeActivity(tx, {
      actorId: userId,
      action: "UPDATE",
      module: "COMMERCIAL_SALE",
      entityId: id,
      reference: commercialSaleReference(updated),
      summary: describeChanges([
        ["Customer", original.customer?.name, updated.customer?.name],
        ["Field staff", fieldStaffName(original), fieldStaffName(updated)],
        ["Total", original.totalAmount, updated.totalAmount, rupees],
        ["Deposit", original.depositAmount, updated.depositAmount, rupees],
        ["Paid", original.paidAmount, updated.paidAmount, rupees],
        ["Discount", original.discount ?? 0, updated.discount ?? 0, rupees],
        ["Lines", original.items.length, updated.items.length],
        ["Empties in", emptiesIn(original), emptiesIn(updated)],
      ]),
    });

    return updated;
  });
}

// =============================================================================
// CYLINDER RETURN
// A separate business event — days or weeks after the invoice. Never an edit.
// =============================================================================

export async function returnCylinders(
  id: number,
  input: CylinderReturnInput,
  userId: number,
) {
  return prisma.$transaction(async (tx) => {
    const sale = await assertCommercialSaleExists(tx, id);
    const itemMap = new Map(sale.items.map((item) => [item.id, item]));

    const returns = input.items.filter((row) => row.returnQty > 0);
    if (returns.length === 0)
      throw new BadRequestError("No cylinders to return");

    for (const { itemId, returnQty } of returns) {
      const item = itemMap.get(itemId);

      if (!item)
        throw new NotFoundError(`Line item #${itemId} not found on this sale`);

      if (item.saleType !== CommercialSaleType.RENT)
        throw new BadRequestError(
          "Only rented cylinders can be returned — this line is not a rental",
        );

      const outstanding = item.cylindersDispatched - item.cylindersReturned;

      if (returnQty > outstanding)
        throw new ConflictError("Return quantity exceeds cylinders held", {
          itemId,
          outstanding,
          returnQty,
        });

      // 1. Line-item custody counter
      await tx.commercialSaleItem.update({
        where: { id: itemId },
        data: { cylindersReturned: { increment: returnQty } },
      });

      // 2. Ledger row — empties arrive back in the godown
      await tx.cylinderTransaction.create({
        data: {
          productId: item.productId!,
          txnType: TxnType.CYLINDER_RETURN,
          filledDelta: 0,
          emptyDelta: returnQty,
          refType: RefType.COMMERCIAL_SALE,
          refId: id,
          notes: `Cylinder return — COM #${id} item #${itemId}`,
        },
      });

      // 3. Godown cache
      await tx.godownInventory.update({
        where: { productId: item.productId! },
        data: { emptyQty: { increment: returnQty } },
      });

      // 4. Customer holds fewer cylinders now
      await tx.customerCylinderLedger.update({
        where: {
          productId_customerId: {
            productId: item.productId!,
            customerId: sale.customerId!,
          },
        },
        data: { pendingCylinder: { decrement: returnQty } },
      });
    }

    await tx.commercialSale.update({
      where: { id },
      data: { updatedById: userId },
    });

    // "2 × 19 kg empties returned" — one phrase per line returned against
    const returned = returns.map(({ itemId, returnQty }) => {
      const item = itemMap.get(itemId)!;
      const name = item.product?.name ?? `Product #${item.productId}`;
      return `${returnQty} × ${name}`;
    });
    await writeActivity(tx, {
      actorId: userId,
      action: "UPDATE",
      module: "COMMERCIAL_SALE",
      entityId: id,
      reference: commercialSaleReference(sale),
      summary: `${returned.join(", ")} empties returned`,
    });

    return tx.commercialSale.findUniqueOrThrow({
      where: { id },
      include: commercialSaleInclude,
    });
  });
}

// =============================================================================
// DELETE
// Strategy: same reverse phase as update, then soft-delete the header.
// =============================================================================

export async function deleteCommercialSale(id: number, userId: number) {
  return prisma.$transaction(async (tx) => {
    const original = await assertCommercialSaleExists(tx, id);

    // All rented cylinders must be back before the invoice can go away
    assertNoOutstandingCylinders(original.items);

    // 1. Void cylinder ledger rows and undo their godown movement
    await reverseCylinderTransactions(tx, id, `Reversal — COM #${id} deleted`);

    // 2. Restore Stock.quantity
    await restoreStockQuantities(tx, original.items);

    // 2b. Whatever this invoice collected goes back onto the customer
    await reverseRecordedReturns(tx, id, original.customerId!);

    // 3. Reverse customer money ledger
    await reverseCustomerLedger(
      tx,
      original.customerId!,
      id,
      moneyOf(original),
      userId,
    );

    await writeActivity(tx, {
      actorId: userId,
      action: "DELETE",
      module: "COMMERCIAL_SALE",
      entityId: id,
      reference: commercialSaleReference(original),
      summary: describeFields([
        ["Customer", original.customer?.name],
        ["Total", rupees(original.totalAmount)],
        [
          "Deposit",
          Number(original.depositAmount) > 0
            ? rupees(original.depositAmount)
            : null,
        ],
        ["Paid", rupees(original.paidAmount)],
      ]),
    });

    // 4. Soft-delete (items stay for audit, header hidden from queries)
    const deleted = await tx.commercialSale.update({
      where: { id },
      data: { isDeleted: true, updatedById: userId },
    });

    // 5. Not if its deposit has already been given back
    await assertDepositsCoverRefunds(
      tx,
      {
        source: SecurityDepositSource.COMMERCIAL,
        customerId: original.customerId!,
      },
      original.items,
    );

    return deleted;
  });
}
