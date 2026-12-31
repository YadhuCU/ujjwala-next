// The modules an activity entry can name. Stored as the key, shown as the
// label. Client-safe: no Prisma here.

export const ACTIVITY_MODULES = {
  AUTH: "Sign-in",
  LOCATION: "Location",
  VENDOR: "Vendor",
  PRODUCT: "Product",
  CUSTOMER: "Customer",
  CUSTOMER_PAYMENT: "Customer payment",
  PURCHASE: "Purchase",
  DOMESTIC_SALE: "Domestic sale",
  ARB_SALE: "ARB sale",
  COMMERCIAL_SALE: "Commercial sale",
  SECURITY_DEPOSIT: "Security deposit",
  STOCK: "Stock",
  STOCK_ADJUSTMENT: "Stock adjustment",
  EXPENSE: "Expense",
  USER: "User",
  ROLE: "Role",
} as const;

export type ActivityModule = keyof typeof ACTIVITY_MODULES;

export const ACTIVITY_MODULE_KEYS = Object.keys(ACTIVITY_MODULES) as [
  ActivityModule,
  ...ActivityModule[],
];

export const ACTIVITY_ACTION_LABEL = {
  CREATE: "Created",
  UPDATE: "Edited",
  DELETE: "Deleted",
  SIGN_IN: "Signed in",
  SIGN_IN_FAILED: "Sign-in failed",
} as const;
