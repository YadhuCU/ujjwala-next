import { z } from "zod";

// "all" is what the filter dropdowns send for "no filter" — treat it as absent.
const allToUndefined = (v: unknown) => (v === "all" || v === "" ? undefined : v);

const DateRangeSchema = z.object({
  from: z.coerce.date("from date is required"),
  to: z.coerce.date("to date is required"),
});

const PaginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const ExportFormatSchema = z.enum(["excel", "pdf"]).default("excel");

export const SaleReportQuerySchema = DateRangeSchema.extend({
  ...PaginationSchema.shape,
  customerId: z.preprocess(allToUndefined, z.coerce.number().int().optional()),
  staffId: z.preprocess(allToUndefined, z.coerce.number().int().optional()),
});

export const PurchaseReportQuerySchema = DateRangeSchema.extend({
  ...PaginationSchema.shape,
  vendorId: z.preprocess(allToUndefined, z.coerce.number().int().optional()),
  staffId: z.preprocess(allToUndefined, z.coerce.number().int().optional()),
});

export const ExpenseReportQuerySchema = DateRangeSchema.extend({
  ...PaginationSchema.shape,
  staffId: z.preprocess(allToUndefined, z.coerce.number().int().optional()),
});

// Agency-wide stock per product — no staff or customer filter
export const ProductWiseQuerySchema = DateRangeSchema;

export const CustomerWiseQuerySchema = DateRangeSchema.extend({
  ...PaginationSchema.shape,
  customerId: z.preprocess(allToUndefined, z.coerce.number().int().optional()),
});

// Agency-wide, like product wise. `category` narrows to one sale module.
export const ProfitReportQuerySchema = DateRangeSchema.extend({
  view: z.enum(["category", "item"]).default("category"),
  category: z.preprocess(
    allToUndefined,
    z.enum(["COMMERCIAL", "DOMESTIC", "ARB"]).optional(),
  ),
});

// One field staff, or (all-scope only) every one. Own-scope is pinned to self.
export const FieldStaffReportQuerySchema = DateRangeSchema.extend({
  staffId: z.preprocess(allToUndefined, z.coerce.number().int().optional()),
});

export type SaleReportQuery = z.infer<typeof SaleReportQuerySchema>;
export type PurchaseReportQuery = z.infer<typeof PurchaseReportQuerySchema>;
export type ExpenseReportQuery = z.infer<typeof ExpenseReportQuerySchema>;
export type ProductWiseQuery = z.infer<typeof ProductWiseQuerySchema>;
export type CustomerWiseQuery = z.infer<typeof CustomerWiseQuerySchema>;
export type ProfitReportQuery = z.infer<typeof ProfitReportQuerySchema>;
export type FieldStaffReportQuery = z.infer<typeof FieldStaffReportQuerySchema>;
export type ExportFormat = z.infer<typeof ExportFormatSchema>;
