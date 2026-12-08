import { z } from "zod";

export const SALE_RATE_MODULES = ["COMMERCIAL", "ARB", "DOMESTIC"] as const;

export const SaleRateQuerySchema = z.object({
  module: z.enum(SALE_RATE_MODULES),
  // Commercial and ARB only — a domestic round has no customer
  customerId: z.coerce.number().int().optional(),
});

export type SaleRateModule = (typeof SALE_RATE_MODULES)[number];
export type SaleRateQuery = z.infer<typeof SaleRateQuerySchema>;
