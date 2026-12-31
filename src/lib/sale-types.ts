// What the sale types are called, and which ones each sale form offers. The
// database keeps its own codes (RENT / SALE / REFILL): the client renamed SALE
// to "Full" on 2026-12-31, which is a label, not a different kind of sale.
// Everything that shows a type goes through `saleTypeLabel`, so a screen, a
// report and its export cannot call it different things. No imports: client
// components and the exports both use it.

export type SaleTypeCode = "RENT" | "SALE" | "REFILL" | "COLLECT";

const LABELS: Record<SaleTypeCode, string> = {
  /** Stays the agency's; the customer holds it until the empty comes back. */
  RENT: "RENT",
  /** The customer buys the cylinder and keeps it. */
  SALE: "FULL",
  /** An even swap: a full for an empty. */
  REFILL: "REFILL",
  /** Form-only: empties picked up, nothing sold. */
  COLLECT: "COLLECT",
};

export function saleTypeLabel(type: string): string {
  return LABELS[type as SaleTypeCode] ?? type;
}

/**
 * The types offered on a new line (the client's list, 2026-12-31). Domestic
 * no longer offers RENT, nor commercial REFILL. The server still understands
 * both: invoices written with them must keep reading, editing and reversing
 * exactly as they were recorded.
 */
export const DOMESTIC_SALE_TYPES = ["REFILL", "SALE"] as const;
export const COMMERCIAL_ROW_TYPES = ["RENT", "SALE", "COLLECT"] as const;

/**
 * What a new domestic line starts on. Nearly every doorstep sale is a swap,
 * and a line left on the default by mistake should not lose the empty.
 */
export const DEFAULT_DOMESTIC_SALE_TYPE = "REFILL" satisfies (typeof DOMESTIC_SALE_TYPES)[number];

/**
 * The choices for one line: what is offered, plus the line's own type when it
 * is one we no longer offer — otherwise opening an old invoice to fix a note
 * would show an empty box and lose how it was sold.
 */
export function saleTypeOptions<T extends SaleTypeCode>(
  offered: readonly T[],
  current: SaleTypeCode | undefined,
): SaleTypeCode[] {
  return current && !(offered as readonly SaleTypeCode[]).includes(current)
    ? [...offered, current]
    : [...offered];
}
