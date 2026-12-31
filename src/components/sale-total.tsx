import { TwoLines } from "@/components/two-lines";
import { totalToPay } from "@/module/security-deposit/security-deposit.rules";

/**
 * A sale list's total: everything that had to be paid, with the deposit in it
 * said quietly underneath — it is money taken, but not a sale.
 */
export function SaleTotal({
  sale,
}: {
  sale: { totalAmount: unknown; depositAmount?: unknown };
}) {
  const deposit = Number(sale.depositAmount) || 0;
  return (
    <TwoLines
      main={`₹${totalToPay(sale).toFixed(2)}`}
      sub={
        deposit > 0 &&
        `incl. ₹${deposit.toLocaleString("en-IN", { maximumFractionDigits: 2 })} deposit`
      }
    />
  );
}
