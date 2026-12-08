// How an activity entry describes a change. Pure, so the wording is tested
// without a database. Every summary is short and in the user's terms: what a
// person would want to read on the activity log, not a dump of the row.

/** ₹4,500.00 — money as the rest of the app shows it. */
export function rupees(value: unknown) {
  const n = Number(value ?? 0);
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type Shown = string | number | boolean | null | undefined;

/**
 * A field that may have changed: its label, the value before and after, and
 * how to show it. Values are compared as shown, so 4500 and "4500.00" (a
 * Decimal before, a number after) do not count as a change.
 */
export type FieldChange = [
  label: string,
  before: unknown,
  after: unknown,
  show?: (value: unknown) => Shown,
];

const plain = (value: unknown): Shown => {
  if (value === null || value === undefined || value === "") return "—";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") return String(value);
  return value as Shown;
};

/** "Total ₹4,500.00 → ₹4,200.00; Paid ₹0.00 → ₹1,000.00" — changed fields only. */
export function describeChanges(changes: FieldChange[]): string | null {
  const parts = changes.flatMap(([label, before, after, show = plain]) => {
    const a = String(show(before) ?? "—");
    const b = String(show(after) ?? "—");
    return a === b ? [] : [`${label} ${a} → ${b}`];
  });
  return parts.length ? parts.join("; ") : null;
}

/** "Total ₹4,500.00; Paid ₹1,000.00" — a record's headline figures. */
export function describeFields(fields: [label: string, value: Shown][]): string | null {
  const parts = fields
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([label, value]) => `${label} ${value}`);
  return parts.length ? parts.join("; ") : null;
}

/** "3 lines" / "1 line" */
export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
