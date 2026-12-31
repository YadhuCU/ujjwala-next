import { describe, expect, it } from "vitest";
import {
  depositTotal,
  lineDeposit,
  suggestedRefund,
  totalToPay,
} from "./security-deposit.rules";

describe("lineDeposit", () => {
  it("is per cylinder", () => {
    expect(lineDeposit({ saleType: "SALE", quantity: 2, securityDeposit: 2050 })).toBe(4100);
  });

  it("counts nothing on a line that takes no deposit, or has none yet", () => {
    expect(lineDeposit({ saleType: "RENT", quantity: 2, securityDeposit: 2050 })).toBe(0);
    expect(lineDeposit({ saleType: "SALE", quantity: 2, securityDeposit: "" })).toBe(0);
    expect(lineDeposit({ saleType: "SALE", quantity: "", securityDeposit: 2050 })).toBe(0);
  });
});

describe("totals", () => {
  it("adds the lines up to the paisa, and the gas to them", () => {
    const deposit = depositTotal([
      { saleType: "SALE", quantity: 3, securityDeposit: 0.1 },
      { saleType: "SALE", quantity: 1, securityDeposit: 2000 },
      { saleType: "REFILL", quantity: 5 },
    ]);
    expect(deposit).toBe(2000.3);
    expect(totalToPay({ totalAmount: 5800, depositAmount: deposit })).toBe(7800.3);
  });

  // Domestic money arrives as text, where "+" would join instead of add
  it("adds money that arrives as text", () => {
    expect(totalToPay({ totalAmount: "5800", depositAmount: "4000" })).toBe(9800);
    expect(totalToPay({ totalAmount: 900 })).toBe(900);
  });
});

describe("suggestedRefund", () => {
  it("offers the average held", () => {
    expect(suggestedRefund({ quantity: 2, amount: 4100, highestDeposit: 2100 })).toBe(2050);
  });

  it("rounds down, so refunding all of them never passes what is held", () => {
    const unit = suggestedRefund({ quantity: 3, amount: 100, highestDeposit: 50 });
    expect(unit).toBe(33.33);
    expect(unit * 3).toBeLessThanOrEqual(100);
  });

  it("keeps an exact amount exact", () => {
    for (const amount of [2000, 2050.55, 1999.99, 0.07])
      expect(suggestedRefund({ quantity: 1, amount, highestDeposit: amount })).toBe(amount);
  });

  it("does not offer money left from an earlier, smaller refund", () => {
    expect(suggestedRefund({ quantity: 1, amount: 2500, highestDeposit: 2000 })).toBe(2000);
  });

  it("offers nothing when nothing is held", () => {
    expect(suggestedRefund({ quantity: 0, amount: 500, highestDeposit: 2000 })).toBe(0);
  });
});
