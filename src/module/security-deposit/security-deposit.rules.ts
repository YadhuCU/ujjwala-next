// What a security deposit is worth, line by line. Shared by the sale services,
// the sale forms and the reports, so a form can never promise a figure the
// server works out differently. No Prisma here: client components use it.
//
// A deposit is typed per cylinder and only on a Full (SALE) line — the one
// where the cylinder stays with the customer. It is not part of the price: it
// has no discount, and it is never in `netTotal` or `totalAmount`.

const round2 = (value: number) => Math.round(value * 100) / 100;

type DepositLine = {
  saleType?: string;
  quantity?: unknown;
  securityDeposit?: unknown;
};

/** Only a Full line leaves the cylinder behind, so only it takes a deposit. */
export const takesDeposit = (saleType: string | undefined) =>
  saleType === "SALE";

/** quantity × deposit per cylinder; 0 on every other kind of line. */
export function lineDeposit(line: DepositLine): number {
  if (!takesDeposit(line.saleType)) return 0;
  return round2((Number(line.quantity) || 0) * (Number(line.securityDeposit) || 0));
}

/** The sale's `depositAmount`: every line's deposit added up. */
export function depositTotal(lines: readonly DepositLine[]): number {
  return round2(lines.reduce((sum, line) => sum + lineDeposit(line), 0));
}

/** What the customer has to pay: the gas and the deposit. */
export const totalToPay = (sale: {
  totalAmount: unknown;
  depositAmount?: unknown;
}) => round2((Number(sale.totalAmount) || 0) + (Number(sale.depositAmount) || 0));

/**
 * What to offer per cylinder on a refund: the average held, rounded down so
 * that refunding every cylinder at it can never come to more than is held.
 *
 * Capped at the highest deposit actually taken. A cylinder once refunded for
 * less than its deposit (a damaged one) leaves money behind, which would
 * otherwise be spread over the cylinders bought later and offered back with
 * them.
 */
export function suggestedRefund(held: {
  quantity: number;
  amount: number;
  highestDeposit: number;
}): number {
  if (held.quantity <= 0) return 0;
  // The nudge keeps a clean average (2000 / 1) from flooring to 1999.99
  const average = Math.floor((held.amount / held.quantity) * 100 + 1e-6) / 100;
  return Math.min(average, held.highestDeposit);
}
