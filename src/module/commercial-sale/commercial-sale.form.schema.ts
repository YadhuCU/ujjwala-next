import { CommercialSaleType, PaymentType } from "@/generated/enums";
import { format } from "date-fns";
import { z } from "zod";
import { assignReturns } from "@/lib/sale-empties";
import { takesDeposit } from "@/module/security-deposit/security-deposit.rules";

const emptyToUndefined = (value: string) =>
  value.trim() === "" ? undefined : value;

/**
 * A row on the invoice form. RENT / SALE / REFILL sell a filled cylinder from
 * a stock batch; COLLECT is form-only — empties picked up with nothing sold,
 * so it names a product rather than a batch and charges nothing.
 */
export const COLLECT = "COLLECT" as const;
export const ROW_TYPES = [...Object.values(CommercialSaleType), COLLECT] as const;
export type CommercialRowType = (typeof ROW_TYPES)[number];

/**
 * RENT rows may also record empties collected for their product. A Full (SALE)
 * row has the security deposit in that place: empties handed back beside it go
 * on a COLLECT row.
 */
export const takesEmpties = (type: CommercialRowType | undefined) =>
  type === CommercialSaleType.RENT;

const optionalNumber = z.preprocess(
  (v) => (v === "" || v === null ? undefined : v),
  z.coerce.number().optional(),
);

export const CommercialSaleItemFormSchema = z
  .object({
    // RENT: the customer holds it. SALE: outright. REFILL: swapped for their
    // empty on the spot — no custody to track. COLLECT: empties only.
    saleType: z.enum(ROW_TYPES, "Select rent, full or collect"),

    stockId: optionalNumber,

    // COLLECT rows only: which product the empties are
    productId: optionalNumber,

    quantity: optionalNumber,

    salePrice: optionalNumber,

    // Rupees off each cylinder on this line — pre-filled from the customer,
    // changeable per product
    unitDiscount: optionalNumber,

    // Empties of this row's product collected on this visit (RENT and COLLECT
    // rows)
    emptiesCollected: optionalNumber,

    // Full (SALE) rows only: rupees taken per cylinder, on top of the gas
    securityDeposit: optionalNumber,
  })
  .superRefine((row, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });

    if (row.saleType === COLLECT) {
      if (!row.productId) issue("productId", "Select the product collected");
      if (!row.emptiesCollected || row.emptiesCollected < 1)
        issue("emptiesCollected", "Enter how many empties came back");
      return;
    }

    if (!row.stockId) issue("stockId", "Select a stock");
    if (!row.quantity || row.quantity < 1 || !Number.isInteger(row.quantity))
      issue("quantity", "Quantity must be greater than 0");
    if (row.salePrice === undefined || row.salePrice < 0)
      issue("salePrice", "Enter the rate");
    if ((row.unitDiscount ?? 0) < 0)
      issue("unitDiscount", "Unit discount cannot be negative");
    if ((row.emptiesCollected ?? 0) < 0)
      issue("emptiesCollected", "Cannot be negative");
    // Asked for every time, never assumed: a blank one is a deposit forgotten
    if (takesDeposit(row.saleType)) {
      if (row.securityDeposit === undefined)
        issue("securityDeposit", "Enter the deposit, or 0 if none");
      else if (row.securityDeposit < 0)
        issue("securityDeposit", "Cannot be negative");
    }
  });

export const CommercialSaleFormSchema = z
  .object({
    customerId: z.number("Customer is required").int("Customer is required"),

    // Whose round it was — the office picks; field staff are themselves
    fieldStaffId: optionalNumber,

    invoiceDate: z.date("Invoice date is required"),

    paymentType: z.enum(PaymentType, "Payment type is required"),

    paidAmount: z.coerce
      .number()
      .min(0, "Paid amount cannot be negative")
      .default(0),

    notes: z
      .string()
      .transform((v) => emptyToUndefined(v))
      .optional(),

    items: z.array(CommercialSaleItemFormSchema),
  })
  .refine((data) => data.items.length > 0, {
    message: "Add a row — something sold, or empties collected",
    path: ["items"],
  });

export type CommercialSaleFormValues = z.infer<typeof CommercialSaleFormSchema>;

export type CommercialSaleFormRow = CommercialSaleFormValues["items"][number];

/** What the form posts: sale lines, and empties collected per product. */
export type CommercialSalePayload = Omit<CommercialSaleFormValues, "items" | "invoiceDate"> & {
  /** `yyyy-MM-dd`: the day as picked, never `toISOString()` (a day early in India). */
  invoiceDate: string;
  items: {
    stockId: number;
    saleType: CommercialSaleType;
    quantity: number;
    salePrice: number;
    unitDiscount?: number;
    securityDeposit?: number;
  }[];
  returns: { productId: number; quantity: number }[];
};

/**
 * Form rows → the API payload. Sale rows become sale lines; empties typed on
 * any row are summed per product into `returns` — the server keys collections
 * on product, since custody can come from an opening balance with no invoice
 * behind it. `productOfStock` says which product a batch is.
 */
export function toCommercialSalePayload(
  values: CommercialSaleFormValues,
  productOfStock: (stockId: number) => number | undefined,
): CommercialSalePayload {
  const items: CommercialSalePayload["items"] = [];
  const collected = new Map<number, number>();

  for (const row of values.items) {
    const empties = Math.max(Number(row.emptiesCollected) || 0, 0);

    if (row.saleType === COLLECT) {
      if (row.productId && empties > 0)
        collected.set(row.productId, (collected.get(row.productId) ?? 0) + empties);
      continue;
    }

    items.push({
      stockId: Number(row.stockId),
      saleType: row.saleType,
      quantity: Number(row.quantity),
      salePrice: Number(row.salePrice),
      ...(row.unitDiscount ? { unitDiscount: Number(row.unitDiscount) } : {}),
      ...(takesDeposit(row.saleType)
        ? { securityDeposit: Number(row.securityDeposit) || 0 }
        : {}),
    });

    const productId = takesEmpties(row.saleType)
      ? productOfStock(Number(row.stockId))
      : undefined;
    if (productId && empties > 0)
      collected.set(productId, (collected.get(productId) ?? 0) + empties);
  }

  return {
    ...values,
    invoiceDate: format(values.invoiceDate, "yyyy-MM-dd"),
    items,
    returns: [...collected].map(([productId, quantity]) => ({ productId, quantity })),
  };
}

/**
 * A saved invoice → form rows, for editing. Each product's collected empties
 * go on the first RENT line of that product; one with no such line becomes a
 * COLLECT row, so nothing recorded silently disappears.
 */
export function rowsFromSale(
  items: {
    stockId?: number;
    productId?: number;
    saleType: CommercialSaleType;
    quantity: number;
    salePrice?: number;
    unitDiscount?: number | "";
    securityDeposit?: number;
  }[],
  returns: { productId: number; quantity: number }[],
): CommercialSaleFormRow[] {
  const rows: CommercialSaleFormRow[] = items.map((item) => ({
    saleType: item.saleType,
    stockId: item.stockId,
    productId: item.productId,
    quantity: item.quantity,
    salePrice: item.salePrice ?? 0,
    unitDiscount: item.unitDiscount === "" ? undefined : item.unitDiscount,
    emptiesCollected: 0,
    securityDeposit: item.securityDeposit,
  }));

  // The same rule the lists and reports use to place a collection on a line
  const { onItem, unmatched } = assignReturns(items, returns);
  rows.forEach((row, index) => {
    row.emptiesCollected = onItem[index];
  });
  for (const collected of unmatched)
    rows.push({
      saleType: COLLECT,
      productId: collected.productId,
      emptiesCollected: collected.quantity,
    });

  return rows;
}

/* ---------- Cylinder return (separate business event) ---------- */

export const CylinderReturnFormSchema = z.object({
  items: z
    .array(
      z.object({
        itemId: z.number().int(),
        returnQty: z.coerce
          .number()
          .int()
          .min(0, "Return quantity cannot be negative"),
      }),
    )
    .min(1, "Nothing to return"),
});

export type CylinderReturnFormValues = z.infer<typeof CylinderReturnFormSchema>;
