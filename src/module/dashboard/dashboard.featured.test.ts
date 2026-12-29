import { describe, expect, it } from "vitest";
import { splitFeatured, weightInKg } from "./dashboard.featured";

const row = (productName: string, filledQty: number, weight?: string) => ({
  productName,
  weight,
  filledQty,
  emptyQty: 0,
  withCustomers: 0,
});

describe("weightInKg", () => {
  it("reads the weight out of a product name", () => {
    expect(weightInKg("19 KG FILLED CYLINDER")).toBe(19);
    expect(weightInKg("47.5 KG LOT FILLED CYLINDER")).toBe(47.5);
    expect(weightInKg("Commercial 19kg")).toBe(19);
    expect(weightInKg("119 kg")).toBe(119);
    expect(weightInKg("Induction cooker")).toBeUndefined();
    expect(weightInKg(undefined)).toBeUndefined();
  });
});

describe("splitFeatured", () => {
  it("leads with the 19 kg even when another size has more", () => {
    const { featured, isMainSize, others } = splitFeatured([
      row("47.5 KG LOT", 90),
      row("19 KG FILLED", 5),
      row("5 KG BLUE", 0),
    ]);
    expect(featured?.productName).toBe("19 KG FILLED");
    expect(isMainSize).toBe(true);
    // The size with nothing anywhere is not listed
    expect(others.map((r) => r.productName)).toEqual(["47.5 KG LOT"]);
  });

  it("still leads with the 19 kg when there are none left", () => {
    expect(splitFeatured([row("19 KG", 0), row("5 KG", 3)]).featured?.productName).toBe("19 KG");
  });

  it("trusts the weight field over the name", () => {
    expect(splitFeatured([row("Big blue", 1, "19 kg"), row("Other", 9)]).featured?.productName).toBe("Big blue");
  });

  it("falls back to the size the agency has most of", () => {
    const { featured, isMainSize } = splitFeatured([row("5 KG", 3), row("47.5 KG", 8)]);
    expect(featured?.productName).toBe("47.5 KG");
    expect(isMainSize).toBe(false);
  });

  it("features nothing when there are no cylinders", () => {
    expect(splitFeatured([row("5 KG", 0)]).featured).toBeUndefined();
    expect(splitFeatured([]).featured).toBeUndefined();
  });
});
