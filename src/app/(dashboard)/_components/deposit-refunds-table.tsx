"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ColumnDef } from "@tanstack/react-table";
import { Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTable } from "@/components/data-table";
import { TwoLines } from "@/components/two-lines";
import { SecurityDepositSource } from "@/generated/enums";
import { usePermission } from "@/hooks/use-permissions";
import { PERMISSIONS } from "@/lib/permissions";
import { depositRefundsOptions } from "@/lib/query-options";
import type { RefundResponse } from "@/module/security-deposit/security-deposit.serializer";
import { ReverseRefundAlert } from "./reverse-refund-alert";

const refundDay = (refund: RefundResponse) =>
  new Date(refund.createdAt).toLocaleDateString("en-IN");

const staffName = (person: RefundResponse["fieldStaff"]) =>
  person?.name || person?.username;

/**
 * Domestic deposits given back, under the domestic sales list. Commercial ones
 * sit on the customer's own transactions instead.
 */
export function DomesticDepositRefunds() {
  const { hasPermission } = usePermission();
  const canReverse = hasPermission(PERMISSIONS.SECURITY_DEPOSIT_REFUND);
  const [reversing, setReversing] = useState<RefundResponse | null>(null);

  const { data: refunds, isLoading } = useQuery(
    depositRefundsOptions({ source: SecurityDepositSource.DOMESTIC, limit: 100 }),
  );

  const columns: ColumnDef<RefundResponse>[] = [
    {
      id: "refundNo",
      header: "Refund no",
      accessorFn: (r) => `${r.refundNo ?? ""} ${refundDay(r)}`,
      cell: ({ row }) => (
        <TwoLines main={row.original.refundNo ?? "—"} sub={refundDay(row.original)} />
      ),
    },
    {
      id: "fieldStaff",
      header: "Field staff",
      accessorFn: (r) => staffName(r.fieldStaff) ?? "",
    },
    {
      id: "notes",
      header: "House or customer",
      accessorFn: (r) => r.notes ?? "",
      cell: ({ row }) => row.original.notes ?? "—",
    },
    {
      id: "returned",
      header: "Returned",
      accessorFn: (r) => `${r.quantity} × ${r.product.name}`,
    },
    {
      id: "amount",
      header: "Refunded",
      accessorFn: (r) => r.amount,
      cell: ({ row }) => {
        const refund = row.original;
        return (
          <TwoLines
            main={
              <span className={refund.reversedAt ? "line-through" : undefined}>
                ₹{refund.amount.toFixed(2)}
              </span>
            }
            sub={refund.settlement === "CHEQUE" ? "Cheque" : "Cash"}
          />
        );
      },
    },
  ];

  if (canReverse)
    columns.push({
      id: "actions",
      header: () => <div className="text-right">Actions</div>,
      cell: ({ row }) => (
        <div className="text-right">
          {row.original.reversedAt ? (
            <Badge variant="secondary">Reversed</Badge>
          ) : (
            <Button
              variant="ghost"
              size="icon"
              title="Reverse this refund"
              onClick={() => setReversing(row.original)}
            >
              <Undo2 className="text-destructive h-4 w-4" />
            </Button>
          )}
        </div>
      ),
    });

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Deposit refunds</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <DataTable
              columns={columns}
              data={refunds ?? []}
              searchPlaceholder="Search refunds..."
            />
          )}
        </CardContent>
      </Card>

      <ReverseRefundAlert
        refundId={reversing?.id ?? null}
        refundNo={reversing?.refundNo}
        onClose={() => setReversing(null)}
      />
    </>
  );
}
