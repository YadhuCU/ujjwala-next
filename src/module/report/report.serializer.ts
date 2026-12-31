import type {
  getCustomerWiseReport,
  getProductWiseReport,
  getProfitReport,
} from "./report.service";
import { Prisma } from "@/generated/client";

/**
 * Report rows go out as plain numbers, like every other module. Without this
 * the client receives Prisma Decimals as strings and every page has to remember
 * to wrap each field in Number().
 */

type Money = Prisma.Decimal | null;

const money = (value: Money) => (value === null ? undefined : value.toNumber());

// ─── Sale reports (dom / arb / commercial share a shape) ─────────────────────

export type SaleReportRow = {
  id: number;
  trNo: string | null;
  createdAt: Date;
  /** Gas only. */
  totalAmount: Money;
  /** Dom and commercial; ARB takes no deposits. */
  depositAmount?: Money;
  paidAmount: Money;
  discount: Money;
  paymentType: string;
  customer: { id: number; name: string } | null;
  createdBy: { id: number; name: string | null } | null;
  /** Domestic sales only: who made the round. */
  fieldStaff?: { id: number; name: string | null } | null;
  items: {
    id: number;
    quantity: number;
    salePrice: Money;
    netTotal: Money;
    saleType?: string;
    securityDeposit?: Money;
    productId: number | null;
    cylindersDispatched?: number;
    cylindersReturned?: number;
    /** Domestic RENT lines. */
    emptiesCollected?: number;
    product: { name: string } | null;
    stock: { batchNo: string } | null;
  }[];
  /** Commercial only: empties collected on the invoice, per product. */
  returns?: {
    id: number;
    productId: number;
    quantity: number;
    product: { name: string } | null;
  }[];
  /** Commercial only: product id → held by the customer after the invoice. */
  custodyAfter?: Record<number, number>;
};

export function serializeSaleReportRow(row: SaleReportRow) {
  return {
    ...row,
    totalAmount: money(row.totalAmount) ?? 0,
    depositAmount: money(row.depositAmount ?? null) ?? 0,
    paidAmount: money(row.paidAmount) ?? 0,
    discount: money(row.discount),
    customer: row.customer ?? undefined,
    createdBy: row.createdBy ?? undefined,
    fieldStaff: row.fieldStaff ?? undefined,
    items: row.items.map((item) => ({
      ...item,
      salePrice: money(item.salePrice),
      netTotal: money(item.netTotal),
      securityDeposit: money(item.securityDeposit ?? null),
      product: item.product ?? undefined,
      stock: item.stock ?? undefined,
    })),
  };
}

// ─── Purchase report ─────────────────────────────────────────────────────────

export type PurchaseReportRow = {
  id: number;
  invoiceNo: string | null;
  purchaseDate: Date;
  totalCost: Prisma.Decimal;
  vendor: { id: number; name: string } | null;
  items: {
    id: number;
    batchNo: string;
    quantity: number;
    purchaseType: string;
    unitCost: Money;
    totalCost: Money;
    product: { name: string } | null;
  }[];
};

export function serializePurchaseReportRow(row: PurchaseReportRow) {
  return {
    ...row,
    invoiceNo: row.invoiceNo ?? undefined,
    totalCost: row.totalCost.toNumber(),
    vendor: row.vendor ?? undefined,
    items: row.items.map((item) => ({
      ...item,
      unitCost: money(item.unitCost),
      totalCost: money(item.totalCost),
      product: item.product ?? undefined,
    })),
  };
}

// ─── Expense report ──────────────────────────────────────────────────────────

export type ExpenseReportRow = {
  id: number;
  expense: string | null;
  date: Date | null;
  amount: Money;
  createdBy: { id: number; name: string | null } | null;
};

export function serializeExpenseReportRow(row: ExpenseReportRow) {
  return {
    ...row,
    expense: row.expense ?? undefined,
    date: row.date ?? undefined,
    amount: money(row.amount) ?? 0,
    createdBy: row.createdBy ?? undefined,
  };
}

// ─── Response envelopes the report pages consume ─────────────────────────────

export type ReportPagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type SaleReportSummary = {
  invoiceCount: number;
  totalSubtotal: number;
  totalDiscount: number;
  totalNetTotal: number;
  /** Security deposits, beside the sales and never in them. */
  totalDeposit: number;
};

export type SaleReportResponse = {
  summary: SaleReportSummary;
  data: ReturnType<typeof serializeSaleReportRow>[];
  pagination: ReportPagination;
};

export type PurchaseReportResponse = {
  summary: { invoiceCount: number; totalAmount: number };
  data: ReturnType<typeof serializePurchaseReportRow>[];
  pagination: ReportPagination;
};

export type ExpenseReportResponse = {
  summary: { expenseCount: number; totalAmount: number };
  data: ReturnType<typeof serializeExpenseReportRow>[];
  pagination: ReportPagination;
};

// The service builds these rows itself (they carry no Prisma types), so the
// client takes its shape straight from the service, as the dashboard does.
export type ProductWiseResponse = Awaited<
  ReturnType<typeof getProductWiseReport>
>;
export type ProfitReportResponse = Awaited<
  ReturnType<typeof getProfitReport>
>;
export type CustomerWiseResponse = Awaited<
  ReturnType<typeof getCustomerWiseReport>
>;
