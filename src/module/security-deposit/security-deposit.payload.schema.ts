import { z } from "zod";
import {
  DepositSettlement,
  PaymentType,
  SecurityDepositSource,
} from "@/generated/enums";

const emptyToUndefined = (v: unknown) => (v === "" ? undefined : v);

const refundFields = {
  productId: z.number().int(),
  quantity: z.number().int().min(1),
  // Rupees back per cylinder. The amount it comes to is worked out by the
  // service — never sent.
  unitAmount: z.number().min(0.01),
  notes: z.preprocess(emptyToUndefined, z.string().optional()),
};

/**
 * A deposit given back. Commercial: the customer's, in cash, by cheque or off
 * what they owe. Domestic: handed over by a field staff member — there is no
 * customer account to take it off, so cash or cheque only.
 */
export const CreateRefundSchema = z
  .discriminatedUnion("source", [
    z.object({
      source: z.literal(SecurityDepositSource.COMMERCIAL),
      customerId: z.number().int(),
      settlement: z.enum(DepositSettlement),
      ...refundFields,
    }),
    z.object({
      source: z.literal(SecurityDepositSource.DOMESTIC),
      fieldStaffId: z.number().int(),
      settlement: z.enum(PaymentType),
      ...refundFields,
    }),
  ])
  .transform((data) => ({
    ...data,
    unitAmount: Math.round(data.unitAmount * 100) / 100,
  }));

/** Commercial deposits are a customer's; domestic ones are the agency's. */
export const DepositsHeldQuerySchema = z
  .object({
    source: z.enum(SecurityDepositSource),
    customerId: z.coerce.number().int().optional(),
  })
  .refine(
    (query) =>
      query.source === SecurityDepositSource.DOMESTIC ||
      query.customerId !== undefined,
    { message: "Say which customer", path: ["customerId"] },
  );

export const RefundQuerySchema = z.object({
  source: z.enum(SecurityDepositSource).optional(),
  customerId: z.coerce.number().int().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateRefundInput = z.infer<typeof CreateRefundSchema>;
export type DepositsHeldQuery = z.infer<typeof DepositsHeldQuerySchema>;
export type RefundQuery = z.infer<typeof RefundQuerySchema>;
