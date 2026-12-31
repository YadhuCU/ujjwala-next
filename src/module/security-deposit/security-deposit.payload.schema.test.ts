import { describe, expect, it } from "vitest";
import {
  CreateRefundSchema,
  DepositsHeldQuerySchema,
} from "./security-deposit.payload.schema";
import { refundFormSchema } from "./security-deposit.form.schema";

const fields = { productId: 1, quantity: 1, unitAmount: 2000 };

describe("CreateRefundSchema", () => {
  it("takes a commercial refund against dues, and rounds to the paisa", () => {
    const parsed = CreateRefundSchema.parse({
      ...fields,
      source: "COMMERCIAL",
      customerId: 1,
      settlement: "DUES",
      unitAmount: 1999.999,
      notes: "",
    });
    expect(parsed.unitAmount).toBe(2000);
    expect(parsed.notes).toBeUndefined();
  });

  it("refuses dues on a domestic refund: there is no customer account", () => {
    const domestic = { ...fields, source: "DOMESTIC", fieldStaffId: 2 };
    expect(CreateRefundSchema.safeParse({ ...domestic, settlement: "DUES" }).success).toBe(false);
    expect(CreateRefundSchema.safeParse({ ...domestic, settlement: "CASH" }).success).toBe(true);
  });

  it("needs a customer or a field staff, a whole cylinder and some money", () => {
    const ok = { ...fields, source: "COMMERCIAL", customerId: 1, settlement: "CASH" };
    expect(CreateRefundSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { customerId: undefined },
      { quantity: 0 },
      { quantity: 1.5 },
      { unitAmount: 0 },
      { unitAmount: -5 },
      { source: "DOMESTIC" },
    ])
      expect(CreateRefundSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
  });

  // The server works the amount out; one sent by hand must not be believed
  it("drops an amount sent by the client", () => {
    const parsed = CreateRefundSchema.parse({
      ...fields,
      source: "COMMERCIAL",
      customerId: 1,
      settlement: "CASH",
      amount: 1,
    });
    expect(parsed).not.toHaveProperty("amount");
  });
});

describe("DepositsHeldQuerySchema", () => {
  it("needs a customer for commercial, none for domestic", () => {
    expect(DepositsHeldQuerySchema.safeParse({ source: "COMMERCIAL" }).success).toBe(false);
    expect(DepositsHeldQuerySchema.parse({ source: "COMMERCIAL", customerId: "7" }).customerId).toBe(7);
    expect(DepositsHeldQuerySchema.safeParse({ source: "DOMESTIC" }).success).toBe(true);
  });
});

describe("refundFormSchema", () => {
  it("asks for the field staff on a domestic refund only", () => {
    const values = { ...fields, settlement: "CASH" };
    expect(refundFormSchema(false).safeParse(values).success).toBe(true);
    const domestic = refundFormSchema(true).safeParse(values);
    expect(domestic.error?.issues[0].path).toEqual(["fieldStaffId"]);
  });
});
