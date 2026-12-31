"use client";

import { toast } from "sonner";
import { DeleteAlert } from "@/components/delete-alert";
import { useApiMutation } from "@/hooks/use-api";
import { queryKeys } from "@/lib/query-keys";

/** Asks before undoing a deposit refund, then undoes it. */
export function ReverseRefundAlert({
  refundId,
  refundNo,
  onClose,
}: {
  /** Null while nothing is being reversed. */
  refundId: number | null;
  refundNo?: string;
  onClose: () => void;
}) {
  const reverseMutation = useApiMutation({
    url: `/api/security-deposits/refunds/${refundId}`,
    method: "DELETE",
    invalidateKeys: [
      queryKeys.securityDeposits.all,
      queryKeys.customerTxn.all,
      queryKeys.commercialSales.all,
      queryKeys.domSales.all,
    ],
    onSuccess: () => {
      toast.success("Deposit refund reversed");
      onClose();
    },
  });

  return (
    <DeleteAlert
      open={refundId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onConfirm={() => reverseMutation.mutate({})}
      isPending={reverseMutation.isPending}
      title={`Reverse refund${refundNo ? ` ${refundNo}` : ""}?`}
      description="The deposit is held again, the money goes back to where it was, and the empty cylinder comes out of the godown. Both the refund and its reversal stay on record."
      confirmLabel="Reverse"
      pendingLabel="Reversing..."
    />
  );
}
