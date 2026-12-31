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
import { domSalesOptions } from "@/lib/query-options";
import { DeleteAlert } from "@/components/delete-alert";
import { queryKeys } from "@/lib/query-keys";
import { DataTable } from "@/components/data-table";
import { PERMISSIONS } from "@/lib/permissions";
import { DomSaleResponse } from "@/module/dom-sale/dom-sale.serializer";
import { ColumnDef } from "@tanstack/react-table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { emptiesOf, toSaleListLines } from "@/lib/sale-empties";
import { saleLineColumns } from "@/components/sale-line-columns";
import { saleTypeLabel } from "@/lib/sale-types";
import { TwoLines } from "@/components/two-lines";
import {
  lineDeposit,
  totalToPay,
} from "@/module/security-deposit/security-deposit.rules";
import { SaleTotal } from "@/components/sale-total";

const saleDay = (sale: DomSaleResponse) =>
  new Date(sale.createdAt).toLocaleDateString("en-IN");

export function DomSalesViewComponent() {
  const router = useRouter();

  const { hasPermission } = usePermission();
  const udpatePurchasePermission = hasPermission(
    PERMISSIONS.DOMESTIC_SALE_UPDATE,
  );
  const deletePurchasePermission = hasPermission(
    PERMISSIONS.DOMESTIC_SALE_DELETE,
  );
  const viewPurchasePermission = hasPermission(PERMISSIONS.DOMESTIC_SALE_READ);

  const [deleteId, setDeleteId] = useState<number | null>(null);

  const { data: domSales } = useSuspenseQuery({
    ...domSalesOptions,
    select: (res) => res.data,
  });

  const deleteMutation = useDeleteMutation({
    invalidateKeys: [
      queryKeys.domSales.all,
      queryKeys.stocks.all,
      queryKeys.securityDeposits.all,
    ],
    onSuccess: () => router.refresh(),
  });

  const columns: ColumnDef<DomSaleResponse>[] = [
    {
      id: "trNo",
      header: "Tr No",
      accessorFn: (sale) => `${sale.trNo ?? ""} ${saleDay(sale)}`,
      // The date sits under the number, which leaves room for the item columns
      cell: ({ row }) => (
        <TwoLines main={row.original.trNo ?? "—"} sub={saleDay(row.original)} />
      ),
    },
    {
      id: "fieldStaff",
      // Sales from before domestic moved to field staff show their customer
      accessorFn: (sale) =>
        sale.fieldStaff?.name ?? sale.fieldStaff?.username ?? "",
      header: "Field staff",
    },
    ...saleLineColumns<DomSaleResponse>(toSaleListLines),
    {
      id: "totalAmount",
      header: "Total amount",
      // What was collected at the door: the gas and any deposit
      accessorFn: totalToPay,
      cell: ({ row }) => <SaleTotal sale={row.original} />,
    },
  ];

  if (
    udpatePurchasePermission ||
    deletePurchasePermission ||
    viewPurchasePermission
  ) {
    columns.push({
      id: "actions",
      header: () => <div className="text-right">Actions</div>,
      cell: ({ row }) => {
        const p = row.original;
        return (
          <div className="text-right">
            {viewPurchasePermission && <DomesticSaleDetailsDialog sale={p} />}
            {udpatePurchasePermission && (
              <Button variant="ghost" size="icon" asChild>
                <Link href={`/dom-sales/${p.id}/edit`}>
                  <Pencil className="w-4 h-4" />
                </Link>
              </Button>
            )}
            {deletePurchasePermission && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setDeleteId(p.id)}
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
          <CardTitle>Domestic Sales List</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={columns}
            data={domSales}
            searchPlaceholder="Search Domestic Sales..."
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
            deleteMutation.mutate(`/api/dom-sales/${deleteId}`);
            setDeleteId(null);
          }
        }}
        isPending={deleteMutation.isPending}
      />
    </>
  );
}

type DomesticSaleDetailsDialogProps = {
  sale: DomSaleResponse;
};

export function DomesticSaleDetailsDialog({
  sale,
}: DomesticSaleDetailsDialogProps) {
  const totalQty = sale.items.reduce(
    (sum, item) => sum + item.quantity,
    0,
  );
  const empties = emptiesOf(sale);
  // Domestic money arrives as text (see dom-sale's routes): always Number()
  const deposit = Number(sale.depositAmount) || 0;
  const hasDeposit = deposit > 0;

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon">
          <Info className="h-4 w-4" />
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Sale #{sale.trNo}</DialogTitle>
        </DialogHeader>

        <div className="space-y-6">
          {/* Sale Summary */}
          <div>
            <h3 className="mb-3 text-sm font-semibold">
              Sale Information
            </h3>

            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <InfoField
                label="Field staff"
                value={
                  sale.fieldStaff?.name ?? sale.fieldStaff?.username ?? "—"
                }
              />

              {sale.customer && (
                <InfoField label="Customer" value={sale.customer.name} />
              )}

              <InfoField
                label="Sale Date"
                value={new Date(sale.createdAt).toLocaleDateString(
                  "en-IN",
                )}
              />

              <InfoField
                label="Payment Type"
                value={sale.paymentType}
              />

              <InfoField
                label="Total Quantity"
                value={String(totalQty)}
              />

              {hasDeposit && (
                <>
                  <InfoField
                    label="Gas"
                    value={`₹${Number(sale.totalAmount).toFixed(2)}`}
                  />
                  <InfoField
                    label="Security deposit"
                    value={`₹${deposit.toFixed(2)}`}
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

              {/* Only an old, customer-linked sale could be left part-paid;
                  totalAmount is already net of the discount. */}
              {sale.customer && (
                <InfoField
                  label="Balance"
                  value={`₹${(
                    Number(sale.totalAmount) - Number(sale.paidAmount)
                  ).toFixed(2)}`}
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

          {/* Line Items */}
          <div>
            <h3 className="mb-3 text-sm font-semibold">
              Sale Items
            </h3>

            <div className="overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted">
                  <tr>
                    <th className="p-3 text-left">Product</th>
                    <th className="p-3 text-left">Batch No</th>
                    <th className="p-3 text-left">Type</th>
                    <th className="p-3 text-right">Qty</th>
                    <th className="p-3 text-right">Empties in</th>
                    <th className="p-3 text-right">Sale Price</th>
                    <th className="p-3 text-right">Net Total</th>
                    {hasDeposit && (
                      <th className="p-3 text-right">Deposit</th>
                    )}
                  </tr>
                </thead>

                <tbody>
                  {sale.items.map((item, index) => (
                    <tr
                      key={item.id}
                      className="border-t"
                    >
                      <td className="p-3">
                        {item.product.name}
                      </td>

                      <td className="p-3">
                        {item.stock.batchNo}
                      </td>

                      <td className="p-3">{saleTypeLabel(item.saleType)}</td>

                      <td className="p-3 text-right">
                        {item.quantity}
                      </td>

                      <td className="p-3 text-right">
                        {empties.onItem[index] || "—"}
                      </td>

                      <td className="p-3 text-right">
                        ₹{Number(item.salePrice).toFixed(2)}
                      </td>

                      <td className="p-3 text-right font-medium">
                        ₹{Number(item.netTotal).toFixed(2)}
                      </td>

                      {hasDeposit && (
                        <td className="p-3 text-right">
                          {lineDeposit(item) > 0 ? (
                            <TwoLines
                              main={`₹${lineDeposit(item).toFixed(2)}`}
                              sub={
                                item.quantity > 1 &&
                                `${item.quantity} × ₹${Number(item.securityDeposit).toFixed(2)}`
                              }
                            />
                          ) : (
                            "—"
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>

                <tfoot className="border-t bg-muted/40 font-medium">
                  <tr>
                    <td colSpan={3} className="p-3">
                      Total
                    </td>

                    <td className="p-3 text-right">
                      {totalQty}
                    </td>

                    <td className="p-3 text-right">
                      {empties.total}
                    </td>

                    <td />

                    <td className="p-3 text-right">
                      ₹{Number(sale.totalAmount).toFixed(2)}
                    </td>

                    {hasDeposit && (
                      <td className="p-3 text-right">₹{deposit.toFixed(2)}</td>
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

type InfoFieldProps = {
  label: string;
  value: string;
};

function InfoField({ label, value }: InfoFieldProps) {
  return (
    <div>
      <p className="text-muted-foreground text-xs">
        {label}
      </p>
      <p className="font-medium">{value}</p>
    </div>
  );
}