"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSuspenseQuery } from "@tanstack/react-query";
import { usePermission } from "@/hooks/use-permissions";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Info, Pencil, Trash2 } from "lucide-react";
import { useDeleteMutation } from "@/hooks/use-api";
import { commercialSalesOptions } from "@/lib/query-options";
import { DeleteAlert } from "@/components/delete-alert";
import { queryKeys } from "@/lib/query-keys";
import { DataTable } from "@/components/data-table";
import { PERMISSIONS } from "@/lib/permissions";
import { ColumnDef } from "@tanstack/react-table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { CommercialSaleResponse } from "@/module/commercial-sale/commercial-sale.serializer";
import { CylinderReturnDialog } from "./commercial-sale-return-dialog";
import { invoiceBalance } from "@/lib/invoice-balance";
import { COLLECT_ONLY, emptiesOf, toSaleListLines } from "@/lib/sale-empties";
import { saleLineColumns } from "@/components/sale-line-columns";
import { saleTypeLabel } from "@/lib/sale-types";
import { TwoLines } from "@/components/two-lines";
import {
  lineDeposit,
  totalToPay,
} from "@/module/security-deposit/security-deposit.rules";
import { SaleTotal } from "@/components/sale-total";

const invoiceDay = (sale: CommercialSaleResponse) =>
  new Date(sale.invoiceDate).toLocaleDateString("en-IN");

/** Whose delivery it was. */
const fieldStaffName = (sale: CommercialSaleResponse) =>
  sale.fieldStaff?.name || sale.fieldStaff?.username;

export function CommercialSalesViewComponent() {
  const router = useRouter();

  const { hasPermission } = usePermission();
  const updatePermission = hasPermission(PERMISSIONS.COMMERCIAL_SALE_UPDATE);
  const deletePermission = hasPermission(PERMISSIONS.COMMERCIAL_SALE_DELETE);
  const viewPermission = hasPermission(PERMISSIONS.COMMERCIAL_SALE_READ);

  const [deleteId, setDeleteId] = useState<number | null>(null);

  const { data } = useSuspenseQuery(commercialSalesOptions);

  const deleteMutation = useDeleteMutation({
    invalidateKeys: [
      queryKeys.commercialSales.all,
      queryKeys.stocks.all,
      queryKeys.customerTxn.all,
      queryKeys.securityDeposits.all,
    ],
    onSuccess: () => router.refresh(),
  });

  const columns: ColumnDef<CommercialSaleResponse>[] = [
    {
      id: "trNo",
      header: "Tr No",
      accessorFn: (sale) => `${sale.trNo ?? ""} ${invoiceDay(sale)}`,
      // The date sits under the number, which leaves room for the item columns
      cell: ({ row }) => (
        <TwoLines main={row.original.trNo ?? "—"} sub={invoiceDay(row.original)} />
      ),
    },
    {
      id: "customer",
      header: "Customer",
      accessorFn: (sale) =>
        `${sale.customer?.name ?? ""} ${fieldStaffName(sale) ?? ""}`,
      cell: ({ row }) => {
        const staff = fieldStaffName(row.original);
        return (
          <TwoLines
            main={row.original.customer?.name ?? "—"}
            sub={staff && `Delivered by ${staff}`}
          />
        );
      },
    },
    ...saleLineColumns<CommercialSaleResponse>(toSaleListLines),
    {
      accessorKey: "paidAmount",
      header: "Paid amount",
      cell: ({ row }) => `₹${Number(row.original.paidAmount).toFixed(2)}`,
    },
    {
      id: "totalAmount",
      header: "Total amount",
      // What the customer had to pay: the gas and any deposit
      accessorFn: totalToPay,
      cell: ({ row }) => <SaleTotal sale={row.original} />,
    },
  ];

  if (updatePermission || deletePermission || viewPermission) {
    columns.push({
      id: "actions",
      header: () => <div className="text-right">Actions</div>,
      cell: ({ row }) => {
        const sale = row.original;
        return (
          <div className="text-right">
            {viewPermission && <CommercialSaleDetailsDialog sale={sale} />}
            {updatePermission && <CylinderReturnDialog sale={sale} />}
            {updatePermission && (
              <Button variant="ghost" size="icon" asChild>
                <Link href={`/commercial-sales/${sale.id}/edit`}>
                  <Pencil className="w-4 h-4" />
                </Link>
              </Button>
            )}
            {deletePermission && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setDeleteId(sale.id)}
              >
                <Trash2 className="w-4 h-4 text-destructive" />
              </Button>
            )}
          </div>
        );
      },
    });
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Commercial Sales List</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={columns}
            data={data}
            searchPlaceholder="Search Commercial Sales..."
          />
        </CardContent>
      </Card>

      <DeleteAlert
        open={deleteId !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteId(null);
        }}
        onConfirm={() => {
          if (deleteId) {
            deleteMutation.mutate(`/api/commercial-sales/${deleteId}`);
            setDeleteId(null);
          }
        }}
        isPending={deleteMutation.isPending}
      />
    </>
  );
}

type CommercialSaleDetailsDialogProps = {
  sale: CommercialSaleResponse;
};

export function CommercialSaleDetailsDialog({
  sale,
}: CommercialSaleDetailsDialogProps) {
  const totalQty = sale.items.reduce((sum, item) => sum + item.quantity, 0);
  const empties = emptiesOf(sale);
  const hasDeposit = sale.depositAmount > 0;
  const balance = invoiceBalance(totalToPay(sale), sale.paidAmount);

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon">
          <Info className="h-4 w-4" />
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Invoice #{sale.trNo}</DialogTitle>
        </DialogHeader>

        <div className="space-y-6">
          <div>
            <h3 className="mb-3 text-sm font-semibold">Invoice Information</h3>

            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <InfoField label="Customer" value={sale.customer?.name ?? "—"} />
              <InfoField
                label="Field staff"
                value={fieldStaffName(sale) ?? "—"}
              />
              <InfoField
                label="Invoice Date"
                value={new Date(sale.invoiceDate).toLocaleDateString("en-IN")}
              />
              <InfoField label="Payment Type" value={sale.paymentType} />
              <InfoField label="Total Quantity" value={String(totalQty)} />
              {hasDeposit && (
                <>
                  <InfoField
                    label="Gas"
                    value={`₹${sale.totalAmount.toFixed(2)}`}
                  />
                  <InfoField
                    label="Security deposit"
                    value={`₹${sale.depositAmount.toFixed(2)}`}
                  />
                </>
              )}
              <InfoField
                label={hasDeposit ? "Total to pay" : "Total Amount"}
                value={`₹${totalToPay(sale).toFixed(2)}`}
              />
              <InfoField
                label="Paid Amount"
                value={`₹${Number(sale.paidAmount).toFixed(2)}`}
              />
              <InfoField
                label="Discount"
                value={`₹${Number(sale.discount ?? 0).toFixed(2)}`}
              />
              <InfoField
                label="Balance"
                value={`₹${balance.balance.toFixed(2)}`}
              />
              {balance.towardEarlierDue > 0 && (
                <InfoField
                  label="Paid toward earlier due"
                  value={`₹${balance.towardEarlierDue.toFixed(2)}`}
                />
              )}
            </div>

            {sale.notes && (
              <div className="mt-4">
                <InfoField label="Notes" value={sale.notes} />
              </div>
            )}
          </div>

          <Separator />

          <div>
            <h3 className="mb-3 text-sm font-semibold">Invoice Items</h3>

            <div className="overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted">
                  <tr>
                    <th className="p-3 text-left">Product</th>
                    <th className="p-3 text-left">Batch No</th>
                    <th className="p-3 text-left">Type</th>
                    <th className="p-3 text-right">Qty</th>
                    <th className="p-3 text-right">Empties in</th>
                    <th className="p-3 text-right">Rate</th>
                    <th className="p-3 text-right">Unit Disc.</th>
                    <th className="p-3 text-right">Net Total</th>
                    {hasDeposit && (
                      <th className="p-3 text-right">Deposit</th>
                    )}
                  </tr>
                </thead>

                <tbody>
                  {sale.items.map((item, index) => (
                    <tr key={item.id} className="border-t">
                      <td className="p-3">{item.product?.name}</td>
                      <td className="p-3">{item.stock?.batchNo}</td>
                      <td className="p-3">{saleTypeLabel(item.saleType)}</td>
                      <td className="p-3 text-right">{item.quantity}</td>
                      <td className="p-3 text-right">
                        {empties.onItem[index] || "—"}
                      </td>
                      <td className="p-3 text-right">
                        ₹{Number(item.salePrice).toFixed(2)}
                      </td>
                      <td className="p-3 text-right">
                        {item.unitDiscount
                          ? `₹${item.unitDiscount.toFixed(2)}`
                          : "—"}
                      </td>
                      <td className="p-3 text-right font-medium">
                        ₹{Number(item.netTotal).toFixed(2)}
                      </td>
                      {hasDeposit && <DepositCell item={item} />}
                    </tr>
                  ))}
                  {/* Collected without selling that product on this invoice */}
                  {empties.unmatched.map((row) => (
                    <tr key={`return-${row.id}`} className="border-t">
                      <td className="p-3">{row.product?.name}</td>
                      <td className="p-3">—</td>
                      <td className="p-3">{COLLECT_ONLY}</td>
                      <td className="p-3 text-right">—</td>
                      <td className="p-3 text-right">{row.quantity}</td>
                      <td colSpan={hasDeposit ? 4 : 3} />
                    </tr>
                  ))}
                </tbody>

                <tfoot className="border-t bg-muted/40 font-medium">
                  <tr>
                    <td colSpan={3} className="p-3">
                      Total
                    </td>
                    <td className="p-3 text-right">{totalQty}</td>
                    <td className="p-3 text-right">{empties.total}</td>
                    <td colSpan={2} />
                    <td className="p-3 text-right">
                      ₹{Number(sale.totalAmount).toFixed(2)}
                    </td>
                    {hasDeposit && (
                      <td className="p-3 text-right">
                        ₹{sale.depositAmount.toFixed(2)}
                      </td>
                    )}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The line's deposit, with the rate it was taken at when there are several. */
function DepositCell({
  item,
}: {
  item: CommercialSaleResponse["items"][number];
}) {
  const deposit = lineDeposit(item);
  return (
    <td className="p-3 text-right">
      {deposit > 0 ? (
        <TwoLines
          main={`₹${deposit.toFixed(2)}`}
          sub={
            item.quantity > 1 &&
            `${item.quantity} × ₹${item.securityDeposit?.toFixed(2)}`
          }
        />
      ) : (
        "—"
      )}
    </td>
  );
}

type InfoFieldProps = {
  label: string;
  value: string;
};

function InfoField({ label, value }: InfoFieldProps) {
  return (
    <div>
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="font-medium">{value}</p>
    </div>
  );
}
