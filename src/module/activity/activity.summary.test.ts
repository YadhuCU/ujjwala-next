import { describe, expect, it } from "vitest";
import { count, describeChanges, describeFields, rupees } from "./activity.summary";

describe("rupees", () => {
  it("shows money the Indian way, with paise", () => {
    expect(rupees(450000)).toBe("₹4,50,000.00");
    expect(rupees("4200.5")).toBe("₹4,200.50");
    expect(rupees(null)).toBe("₹0.00");
  });
});

describe("describeChanges", () => {
  it("lists only what changed, before → after", () => {
    expect(
      describeChanges([
        ["Total", 4500, 4200, rupees],
        ["Paid", "1000.00", 1000, rupees],
        ["Notes", null, "Delivered late"],
      ]),
    ).toBe("Total ₹4,500.00 → ₹4,200.00; Notes — → Delivered late");
  });

  it("says nothing when nothing changed", () => {
    expect(describeChanges([["Name", "Kochi", "Kochi"]])).toBeNull();
  });

  it("compares dates by day", () => {
    expect(
      describeChanges([
        ["Date", new Date("2026-12-08T00:00:00Z"), new Date("2026-12-08T00:00:00Z")],
      ]),
    ).toBeNull();
  });
});

describe("describeFields", () => {
  it("skips blank fields", () => {
    expect(
      describeFields([
        ["Total", rupees(100)],
        ["Notes", undefined],
        ["Lines", count(1, "line")],
      ]),
    ).toBe("Total ₹100.00; Lines 1 line");
  });
});
