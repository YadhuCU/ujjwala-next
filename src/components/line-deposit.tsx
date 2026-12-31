/**
 * The name of the deposit box on a Full line. Shortened where the line is one
 * row of narrow columns, so its input stays level with the ones beside it.
 */
export function DepositLabel() {
  return (
    <span>
      <span className="md:hidden 2xl:inline">Security deposit</span>
      <span className="hidden md:inline 2xl:hidden">Deposit</span> (₹ each)
    </span>
  );
}

/**
 * Under a Full line's own total on a sale form: the deposit it adds. Kept off
 * the total itself, which is the gas — the part that is a sale.
 */
export function LineDeposit({ amount }: { amount: number }) {
  if (amount <= 0) return null;
  return (
    <p className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
      + ₹{amount.toFixed(2)} deposit
    </p>
  );
}
