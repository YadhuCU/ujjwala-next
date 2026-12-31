import { CommercialSaleType, PaymentType } from "@/generated/enums";
import { z } from "zod";
import { takesDeposit } from "@/module/security-deposit/security-deposit.rules";

const emptyToUndefined = (value: string) =>
  value.trim() === "" ? undefined : value;

export const DomSaleItemFormSchema = z.object({
  stockId: z.number("Select a stock").int(),

  quantity: z.coerce.number().int().min(1, "Quantity must be greater than 0"),

  salePrice: z.coerce.number().min(0, "Sale price cannot be negative"),

  // RENT: a full out, the empties handed back counted. REFILL: an even swap,
  // nothing to count. SALE: outright.
  saleType: z
    .enum(CommercialSaleType, "Select refill or full")
    .default(CommercialSaleType.SALE),

  // Filled in with the quantity on a RENT line; lower it if a house had no empty.
  emptiesCollected: z.coerce
    .number()
    .int()
    .min(0, "Cannot be negative")
    .default(0),

  // Full (SALE) lines only: rupees taken per cylinder, on top of the gas
  securityDeposit: z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    z.coerce.number().min(0, "Cannot be negative").optional(),
  ),
})
  .refine((item) => item.emptiesCollected <= item.quantity, {
    message: "More than were handed out",
    path: ["emptiesCollected"],
  })
  // Asked for every time, never assumed: a blank one is a deposit forgotten
  .refine(
    (item) => !takesDeposit(item.saleType) || item.securityDeposit !== undefined,
    { message: "Enter the deposit, or 0 if none", path: ["securityDeposit"] },
  );

// A field staff member's round: no customer, and paid in full at each door.
export const DomSaleFormSchema = z.object({
  // Only shown to the office. A field staff member's own sales are recorded as
  // theirs by the server, so they never send it.
  fieldStaffId: z.number("Select the field staff").int().optional(),

  paymentType: z.enum(PaymentType, "Payment type is required"),

  discount: z.coerce.number().min(0, "Discount cannot be negative").optional(),

  notes: z
    .string()
    .transform((v) => emptyToUndefined(v))
    .optional(),

  items: z.array(DomSaleItemFormSchema),
});

export type DomSaleFormValues = z.infer<typeof DomSaleFormSchema>;
