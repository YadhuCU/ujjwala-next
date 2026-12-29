/**
 * Which commercial cylinder the dashboard opens with. The agency sells mostly
 * 19 kg and asks about it first, so that size leads the cylinder position card
 * and the others follow it. Fixed rather than "best seller of the period", so
 * the card never swaps products under the person reading it. No imports: the
 * card is a client component.
 */
export const FEATURED_WEIGHT_KG = 19;

type PositionRow = {
  productName: string;
  weight?: string;
  filledQty: number;
  emptyQty: number;
  withCustomers: number;
};

const owned = (row: PositionRow) =>
  row.filledQty + row.emptyQty + row.withCustomers;

/** The first "<number> kg" in a label: "19 KG FILLED CYLINDER" → 19. */
export function weightInKg(label: string | undefined): number | undefined {
  const match = /(\d+(?:\.\d+)?)\s*kg/i.exec(label ?? "");
  return match ? Number(match[1]) : undefined;
}

/**
 * The featured product and the rest, busiest first. The weight field is
 * optional and often blank, so the name is read when it is. Without a 19 kg
 * product the one the agency owns most of leads instead; with no cylinders at
 * all there is nothing to feature.
 */
export function splitFeatured<Row extends PositionRow>(
  rows: readonly Row[],
): { featured: Row | undefined; isMainSize: boolean; others: Row[] } {
  const ranked = [...rows].sort((a, b) => owned(b) - owned(a));
  const main = ranked.find(
    (row) => (weightInKg(row.weight) ?? weightInKg(row.productName)) === FEATURED_WEIGHT_KG,
  );
  const featured = main ?? ranked.find((row) => owned(row) > 0);

  return {
    featured,
    isMainSize: main !== undefined,
    others: ranked.filter((row) => row !== featured && owned(row) > 0),
  };
}
