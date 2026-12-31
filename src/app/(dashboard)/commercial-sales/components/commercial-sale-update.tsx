"use client";

import { useRouter, useParams } from "next/navigation";
import { useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useApiMutation } from "@/hooks/use-api";
import { api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import { CommercialSaleResponse } from "@/module/commercial-sale/commercial-sale.serializer";
import { CommercialSaleForm } from "./commercial-sale-form";
import {
  rowsFromSale,
  type CommercialSaleFormValues,
} from "@/module/commercial-sale/commercial-sale.form.schema";
import { totalToPay } from "@/module/security-deposit/security-deposit.rules";

export function CommercialSaleUpdateComponent() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;

  const { data } = useSuspenseQuery({
    queryKey: queryKeys.commercialSales.detail(id),
    queryFn: () => api.getById<CommercialSaleResponse>("commercial-sales", id),
    select: (res) => res.data,
  });

  const updateMutation = useApiMutation({
    url: `/api/commercial-sales/${id}`,
    method: "PUT",
    invalidateKeys: [
      queryKeys.commercialSales.all,
      queryKeys.stocks.all,
      queryKeys.customerTxn.all,
      queryKeys.securityDeposits.all,
    ],
    onSuccess: () => {
      toast.success("Commercial sale updated");
      router.push("/commercial-sales");
    },
  });

  // Each line's own rate. Older invoices have none: those of 2026-11-27 kept
  // one rate on the invoice, and earlier ones only a flat amount, spread over
  // their cylinders here so saving one keeps its total (to the paisa, if it
  // did not divide evenly).
  const cylinders = data.items.reduce((sum, item) => sum + item.quantity, 0);
  const invoiceRate =
    data.unitDiscount ??
    (data.discount && cylinders > 0
      ? Math.round((data.discount / cylinders) * 100) / 100
      : undefined);

  const formDefaults = {
    customerId: data.customerId ?? undefined,
    fieldStaffId: data.fieldStaffId,
    invoiceDate: new Date(data.invoiceDate),
    paymentType: data.paymentType,
    paidAmount: data.paidAmount,
    notes: data.notes ?? "",
    // Sale lines, with what this invoice collected put back on the line of the
    // same product (or a collect row when it sold none of that product)
    items: rowsFromSale(
      data.items.map((item) => ({
        stockId: item.stockId,
        productId: item.productId,
        saleType: item.saleType,
        quantity: item.quantity,
        salePrice: item.salePrice ?? 0,
        // No discount comes back as undefined, which would leave the input uncontrolled
        unitDiscount: item.unitDiscount ?? invoiceRate ?? "",
        securityDeposit: item.securityDeposit,
      })),
      data.returns.map((row) => ({
        productId: row.productId,
        quantity: row.quantity,
      })),
    ),
  } as CommercialSaleFormValues;

  // How this invoice moved the customer's holding, per product: what it
  // collected, less what it rented out that is still with them
  const holdingAdjust: Record<number, number> = {};
  for (const row of data.returns)
    holdingAdjust[row.productId] = (holdingAdjust[row.productId] ?? 0) + row.quantity;
  for (const item of data.items)
    if (item.productId)
      holdingAdjust[item.productId] =
        (holdingAdjust[item.productId] ?? 0) - item.cylindersOutstanding;

  return (
    <CommercialSaleForm
      defaultValues={formDefaults}
      isEditMode
      // What this invoice already added to the customer's balance, so the form
      // can show the due from before it
      original={{
        customerId: data.customerId ?? undefined,
        netCharge: totalToPay(data) - data.paidAmount,
        holdingAdjust,
      }}
      onSubmit={(values) => updateMutation.mutate(values)}
      isPending={updateMutation.isPending}
    />
  );
}
