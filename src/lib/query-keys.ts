// ─── Query Key Factory ──────────────────────────────────────────────────────
// Centralized query keys for TanStack Query.
// Each entity provides: .all (for invalidation), .lists() (for list queries),
// and .detail(id) (for single-item queries).

import { ProductType } from "@/generated/enums";

export const queryKeys = {
  domSales: {
    all: ["dom-sales"] as const,
    lists: () => ["dom-sales"] as const,
    detail: (id: string) => ["dom-sales", id] as const,
    fieldStaff: () => ["dom-sales", "field-staff"] as const,
  },
  arbSales: {
    all: ["arb-sales"] as const,
    lists: () => ["arb-sales"] as const,
    detail: (id: string) => ["arb-sales", id] as const,
  },
  commercialSales: {
    all: ["commercial-sales"] as const,
    lists: () => ["commercial-sales"] as const,
    detail: (id: string) => ["commercial-sales", id] as const,
    fieldStaff: () => ["commercial-sales", "field-staff"] as const,
  },
  expenses: {
    all: ["expenses"] as const,
    lists: () => ["expenses"] as const,
    detail: (id: string) => ["expenses", id] as const,
  },
  customers: {
    all: ["customers"] as const,
    lists: () => ["customers"] as const,
    detail: (id: string) => ["customers", id] as const,
  },
  customerTxn: {
    all: ["customer-txn"] as const,
    detail: (custId: string) => ["customer-txn", custId] as const,
    transactions: (custId: string, params?: object) =>
      ["customer-txn", custId, "transactions", params] as const,
  },
  // Follow both the sales that take a deposit and the refunds that return it
  securityDeposits: {
    all: ["security-deposits"] as const,
    held: (source: string, customerId?: number) =>
      ["security-deposits", "held", source, customerId] as const,
    refunds: (params: object) =>
      ["security-deposits", "refunds", params] as const,
  },
  godown: {
    all: ["godown"] as const,
    status: () => ["godown", "status"] as const,
    movements: (params?: object) => ["godown", "movements", params] as const,
  },
  stockAdjustments: {
    all: ["stock-adjustments"] as const,
    lists: () => ["stock-adjustments"] as const,
    detail: (id: string) => ["stock-adjustments", id] as const,
  },
  stocks: {
    all: ["stocks"] as const,
    lists: (type?: ProductType, includeEmpty?: boolean) =>
      ["stocks", type, includeEmpty] as const,
    detail: (id: string) => ["stocks", id] as const,
  },
  vendors: {
    all: ["vendors"] as const,
    lists: () => ["vendors"] as const,
    detail: (id: string) => ["vendors", id] as const,
  },
  purchases: {
    all: ["purchases"] as const,
    lists: () => ["purchases"] as const,
    detail: (id: string) => ["purchases", id] as const,
  },
  locations: {
    all: ["locations"] as const,
    lists: () => ["locations"] as const,
    detail: (id: string) => ["locations", id] as const,
  },
  products: {
    all: ["products"] as const,
    lists: (type?: ProductType) => ["products", type] as const,
    detail: (id: string) => ["products", id] as const,
  },
  users: {
    all: ["users"] as const,
    lists: () => ["users"] as const,
    detail: (id: string) => ["users", id] as const,
  },
  userTypes: {
    all: ["user-types"] as const,
    lists: () => ["user-types"] as const,
    detail: (id: string) => ["user-types", id] as const,
  },
  dashboard: {
    all: ["dashboard"] as const,
    detail: (view: string, from?: string, to?: string) =>
      ["dashboard", view, from, to] as const,
    cylinders: () => ["dashboard", "cylinders"] as const,
    alerts: (cylinderDays: number, paymentDays: number) =>
      ["dashboard", "alerts", cylinderDays, paymentDays] as const,
  },
  expenseReport: {
    all: ["expense-report"] as const,
    list: (params: object) => ["expense-report", params] as const,
  },
  arbSaleReport: {
    all: ["arb-sale-report"] as const,
    list: (params: object) => ["arb-sale-report", params] as const,
  },
  commercialSaleReport: {
    all: ["commercial-sale-report"] as const,
    list: (params: object) => ["commercial-sale-report", params] as const,
  },
  domSaleReport: {
    all: ["dom-sale-report"] as const,
    list: (params: object) => ["dom-sale-report", params] as const,
  },
  purchaseReport: {
    all: ["purchase-report"] as const,
    list: (params: object) => ["purchase-report", params] as const,
  },
  productWiseReport: {
    all: ["product-wise-report"] as const,
    list: (params: object) => ["product-wise-report", params] as const,
  },
  profitReport: {
    all: ["profit-report"] as const,
    list: (params: object) => ["profit-report", params] as const,
  },
  customerWiseReport: {
    all: ["customer-wise-report"] as const,
    list: (params: object) => ["customer-wise-report", params] as const,
  },
  roles: {
    all: ["roles"] as const,
    lists: () => ["roles"] as const,
    list: (params: object) => ["roles", "list", params] as const,
    options: () => ["roles", "options"] as const,
    detail: (id: string) => ["roles", id] as const,
    audit: (params: object) => ["roles", "audit", params] as const,
  },
  permissions: {
    all: ["permissions"] as const,
    catalogue: () => ["permissions", "catalogue"] as const,
  },
  saleRates: {
    all: ["sale-rates"] as const,
    list: (module: string, customerId?: number) =>
      ["sale-rates", module, customerId] as const,
  },
  fieldStaffReport: {
    all: ["field-staff-report"] as const,
    list: (params: object) => ["field-staff-report", params] as const,
    staff: () => ["field-staff-report", "staff"] as const,
  },
  activityLogs: {
    all: ["activity-logs"] as const,
    list: (params: object) => ["activity-logs", params] as const,
    actors: () => ["activity-logs", "actors"] as const,
  },
};
