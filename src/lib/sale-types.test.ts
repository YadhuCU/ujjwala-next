import { describe, expect, it } from "vitest";
import {
  COMMERCIAL_ROW_TYPES,
  DOMESTIC_SALE_TYPES,
  saleTypeLabel,
  saleTypeOptions,
} from "./sale-types";

describe("saleTypeLabel", () => {
  it("calls an outright sale Full and leaves the others", () => {
    expect(["SALE", "RENT", "REFILL", "COLLECT"].map(saleTypeLabel)).toEqual([
      "FULL",
      "RENT",
      "REFILL",
      "COLLECT",
    ]);
  });
});

describe("saleTypeOptions", () => {
  const labels = (types: string[]) => types.map(saleTypeLabel);

  it("offers refill and full on a domestic line", () => {
    expect(labels(saleTypeOptions(DOMESTIC_SALE_TYPES, "SALE"))).toEqual(["REFILL", "FULL"]);
  });

  it("offers rent, full and collect on a commercial line", () => {
    expect(labels(saleTypeOptions(COMMERCIAL_ROW_TYPES, undefined))).toEqual([
      "RENT",
      "FULL",
      "COLLECT",
    ]);
  });

  it("keeps an old line's own type while it is being edited", () => {
    expect(saleTypeOptions(COMMERCIAL_ROW_TYPES, "REFILL")).toContain("REFILL");
    expect(saleTypeOptions(DOMESTIC_SALE_TYPES, "RENT")).toContain("RENT");
  });
});
