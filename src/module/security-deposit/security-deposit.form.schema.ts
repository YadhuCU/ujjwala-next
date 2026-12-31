import { z } from "zod";
import { DepositSettlement } from "@/generated/enums";

/** The refund dialog. The field staff is asked for on a domestic refund only. */
export const refundFormSchema = (needsFieldStaff: boolean) =>
  z
    .object({
      fieldStaffId: z.number().int().optional(),

      productId: z.number("Select the cylinder").int(),

      quantity: z.coerce
        .number()
        .int("Whole cylinders only")
        .min(1, "Enter how many came back"),

      unitAmount: z.coerce.number().min(0.01, "Enter the amount per cylinder"),

      settlement: z.enum(DepositSettlement, "Select how it is paid back"),

      notes: z
        .string()
        .transform((v) => (v.trim() === "" ? undefined : v))
        .optional(),
    })
    .superRefine((values, ctx) => {
      if (needsFieldStaff && !values.fieldStaffId)
        ctx.addIssue({
          code: "custom",
          path: ["fieldStaffId"],
          message: "Select the field staff who paid it back",
        });
    });

export type RefundFormValues = z.infer<ReturnType<typeof refundFormSchema>>;
