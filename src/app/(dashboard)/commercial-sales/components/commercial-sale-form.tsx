"use client";

import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Resolver } from "react-hook-form";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { FormSummary } from "@/components/form-summary";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { DatePicker } from "@/components/ui/date-picker";
import {
  sortStockOldestFirst,
  stockOptionLabel,
} from "@/module/stock/stock.display";
import {
  commercialSaleFieldStaffOptions,
  customerTxnOptions,
} from "@/lib/query-options";
import {
  useStocks,
  useCustomers,
  useSuggestedRates,
  defaultRate,
} from "@/hooks/use-api";
import { usePermission } from "@/hooks/use-permissions";
import { PERMISSIONS } from "@/lib/permissions";
import { Plus, Trash2 } from "lucide-react";
import {
  COMMERCIAL_ROW_TYPES,
  saleTypeLabel,
  saleTypeOptions,
} from "@/lib/sale-types";
import { CommercialSaleType, PaymentType, ProductType } from "@/generated/enums";
import { CustomerTxnInfo } from "../../_components/customer-txn-info";
import {
  COLLECT,
  ROW_TYPES,
  CommercialSaleFormSchema,
  takesEmpties,
  toCommercialSalePayload,
  type CommercialSaleFormValues,
  type CommercialSalePayload,
} from "@/module/commercial-sale/commercial-sale.form.schema";
import { DepositLabel, LineDeposit } from "@/components/line-deposit";
import {
  depositTotal,
  lineDeposit,
  takesDeposit,
} from "@/module/security-deposit/security-deposit.rules";

interface CommercialSaleFormProps {
  defaultValues?: CommercialSaleFormValues;
  isEditMode?: boolean;
  /**
   * On edit: the customer, what this invoice already added to their balance
   * (total + deposit − paid) and, per product, how much its own lines changed the
   * holding (collected − still rented out). The customer's current figures
   * include this invoice, so these come back off to show the position before.
   */
  original?: {
    customerId?: number;
    netCharge: number;
    holdingAdjust?: Record<number, number>;
  };
  onSubmit: (values: CommercialSalePayload) => void;
  isPending: boolean;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const inr = (value: number) =>
  `₹${value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const round2 = (value: number) => Math.round(value * 100) / 100;

/** The form spells out what a collect row is; elsewhere the plain name does. */
const rowTypeLabel = (type: (typeof ROW_TYPES)[number]) =>
  type === COLLECT ? "COLLECT (empties only)" : saleTypeLabel(type);

// Product · type · qty · rate · unit disc · empties or deposit · total/remove
// (from md up)
const ROW_GRID =
  "grid grid-cols-2 items-start gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,0.6fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_auto]";

// ─── Component ───────────────────────────────────────────────────────────────

export function CommercialSaleForm({
  defaultValues,
  isEditMode = false,
  original,
  onSubmit,
  isPending,
}: CommercialSaleFormProps) {
  const { data: stocks } = useStocks(ProductType.COMMERCIAL);
  // Oldest batch first — the person taking the order should be offered
  // the stock that has been sitting longest.
  const availableStocks = sortStockOldestFirst(
    stocks.filter((s) => s.quantity > 0),
  );
  const productOfStock = (stockId: number) =>
    stocks.find((s) => s.id === stockId)?.productId ?? undefined;

  const { data: customers } = useCustomers();

  // The office may say whose delivery this was, for the field staff report;
  // left empty it is whoever enters it. Field staff are recorded as
  // themselves, so they get no dropdown. The server enforces the same rule.
  const { hasPermission } = usePermission();
  const canPickStaff = hasPermission(
    PERMISSIONS.COMMERCIAL_SALE_RECORD_FOR_OTHERS,
  );
  const { data: session } = useSession();
  const { data: fieldStaff = [] } = useQuery({
    ...commercialSaleFieldStaffOptions,
    enabled: canPickStaff,
  });
  const staffName = session?.user?.name;

  const form = useForm<CommercialSaleFormValues>({
    resolver: zodResolver(
      CommercialSaleFormSchema,
    ) as Resolver<CommercialSaleFormValues>,
    defaultValues: defaultValues ?? {
      items: [
        {
          saleType: CommercialSaleType.RENT,
          stockId: "",
          quantity: "",
          salePrice: "",
          // Controlled from the start: picking a customer fills it in
          unitDiscount: "",
          emptiesCollected: "",
          securityDeposit: "",
        } as never,
      ],
      invoiceDate: new Date(),
      paidAmount: 0,
      paymentType: PaymentType.CASH,
    },
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "items",
  });

  // eslint-disable-next-line react-hooks/incompatible-library -- react-hook-form's watch() cannot be memoized; these values are display-only
  const watchedItems = form.watch("items");
  const selectedCustomerId = form.watch("customerId");
  const rates = useSuggestedRates("COMMERCIAL", selectedCustomerId || undefined);

  /** What the customer holds right now, per product. */
  const { data: customerSummary } = useQuery({
    ...customerTxnOptions(String(selectedCustomerId)),
    enabled: !!selectedCustomerId,
    select: (res) => res.data,
  });

  // Held before this invoice: on edit, take this invoice's own effect back out
  const sameCustomer =
    !!original && original.customerId === selectedCustomerId;
  const heldOf = (productId: number | undefined) => {
    if (!productId) return 0;
    const ledger = customerSummary?.allCylinderLedgers?.find(
      (l) => l.productId === productId,
    );
    const adjust = sameCustomer ? (original?.holdingAdjust?.[productId] ?? 0) : 0;
    return Math.max((ledger?.pendingCylinder ?? 0) + adjust, 0);
  };
  // Products a COLLECT row can name: whatever the customer holds (or held,
  // before this invoice collected it)
  const collectable = (customerSummary?.allCylinderLedgers ?? [])
    .filter((l) => heldOf(l.productId) > 0)
    .map((l) => ({
      productId: l.productId,
      name: l.product?.name ?? `Product #${l.productId}`,
    }));

  const rowProduct = (index: number) => {
    const row = watchedItems?.[index];
    if (!row) return undefined;
    return row.saleType === COLLECT
      ? Number(row.productId) || undefined
      : productOfStock(Number(row.stockId));
  };
  // Empties typed across every row, per product — a customer can only return
  // what they hold
  const collectedByProduct = new Map<number, number>();
  (watchedItems ?? []).forEach((row, index) => {
    if (row.saleType !== COLLECT && !takesEmpties(row.saleType)) return;
    const productId = rowProduct(index);
    if (!productId) return;
    collectedByProduct.set(
      productId,
      (collectedByProduct.get(productId) ?? 0) +
        (Number(row.emptiesCollected) || 0),
    );
  });

  /**
   * Computes grand total from the sale rows — display only. The server
   * recomputes the authoritative total.
   */
  const saleRows = (watchedItems ?? []).filter((r) => r.saleType !== COLLECT);
  const subtotal = saleRows.reduce(
    (sum, item) =>
      sum + (Number(item.quantity) || 0) * (Number(item.salePrice) || 0),
    0,
  );
  // Each line's own unit discount × its quantity
  const discountAmount = round2(
    saleRows.reduce(
      (sum, item) =>
        sum + (Number(item.quantity) || 0) * (Number(item.unitDiscount) || 0),
      0,
    ),
  );
  const gasTotal = round2(subtotal - discountAmount);
  // Taken for the cylinders of the Full rows. The customer pays it with the
  // gas, but it is no part of the sale, and no discount touches it.
  const depositAmount = depositTotal(saleRows);
  const toPay = round2(gasTotal + depositAmount);
  // What a new line starts with: the selected customer's agreed rate
  const customerRate = customers.find((c) => c.id === selectedCustomerId)
    ?.discount;

  // Where the customer's account stands. A payment may cover part of this
  // invoice, all of it, or more — the rest settles an earlier due.
  const paidNow = Number(form.watch("paidAmount")) || 0;
  const previousDue = customerSummary
    ? round2(
        Number(customerSummary.pendingAmount ?? 0) -
          (sameCustomer ? original!.netCharge : 0),
      )
    : undefined;
  const balanceAfter =
    previousDue === undefined
      ? undefined
      : round2(previousDue + toPay - paidNow);
  const beyondInvoice = round2(Math.max(paidNow - toPay, 0));

  const handleSubmit = (values: CommercialSaleFormValues) => {
    const payload = toCommercialSalePayload(values, productOfStock);
    // Left empty, the server records whoever is entering it. Someone recording
    // their own round never names a field staff.
    onSubmit({
      ...payload,
      fieldStaffId: canPickStaff ? values.fieldStaffId : undefined,
    });
  };

  const addRow = (saleType: (typeof ROW_TYPES)[number]) =>
    append({
      saleType,
      stockId: "",
      productId: "",
      quantity: "",
      salePrice: "",
      unitDiscount: saleType === COLLECT ? "" : (customerRate ?? ""),
      emptiesCollected: "",
      securityDeposit: "",
    } as never);

  if (
    process.env.NODE_ENV !== "production" &&
    Object.keys(form.formState.errors).length > 0
  ) {
    console.warn("VALIDATION ERROR", form.formState.errors);
  }

  return (
    <Card className="mr-auto">
      <CardHeader>
        <CardTitle>
          {isEditMode ? "Commercial Sale Details" : "New Commercial Sale"}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(handleSubmit)}
            className="space-y-6"
          >
            {/* Customer Transaction Info */}
            {selectedCustomerId && (
              <CustomerTxnInfo customerId={selectedCustomerId} />
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 place-content-stretch">
              {canPickStaff ? (
                <FormField
                  control={form.control}
                  name="fieldStaffId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Field staff (optional)</FormLabel>
                      <Select
                        onValueChange={(v) => field.onChange(Number(v))}
                        value={field.value ? String(field.value) : ""}
                      >
                        <FormControl>
                          <SelectTrigger className="w-full">
                            <SelectValue
                              placeholder={`Not set — recorded as ${staffName ?? "you"}`}
                            />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {fieldStaff.map((staff) => (
                            <SelectItem key={staff.id} value={String(staff.id)}>
                              {staff.name || staff.username}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ) : (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Field staff</p>
                  <p className="bg-muted/50 flex h-10 items-center rounded-md border px-3 text-sm md:h-9">
                    {staffName ?? "You"}
                  </p>
                </div>
              )}

              <FormField
                control={form.control}
                name="customerId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Customer</FormLabel>
                    <Select
                      onValueChange={(v) => {
                        field.onChange(Number(v));
                        // The customer's agreed unit discount (₹ per
                        // cylinder) on every line as a starting point —
                        // each line can then be changed on its own
                        const rate = customers.find(
                          (c) => c.id === Number(v),
                        )?.discount;
                        (form.getValues("items") ?? []).forEach((_, i) =>
                          form.setValue(
                            `items.${i}.unitDiscount`,
                            rate ?? ("" as never),
                            { shouldDirty: true },
                          ),
                        );
                      }}
                      value={field.value ? String(field.value) : ""}
                    >
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Select Customer" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {customers.map((c) => (
                          <SelectItem key={c.id} value={String(c.id)}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="invoiceDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Invoice Date</FormLabel>
                    <FormControl>
                      <DatePicker date={field.value} setDate={field.onChange} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="paidAmount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Paid Amount (₹)</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        step="0.01"
                        {...field}
                        onChange={(e) =>
                          field.onChange(e.target.valueAsNumber || 0)
                        }
                        placeholder="Enter amount paid."
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Notes</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        placeholder="Add any relevant notes here..."
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="paymentType"
                render={({ field }) => (
                  <FormItem className="space-y-3">
                    <FormLabel>Payment Type</FormLabel>
                    <FormControl>
                      <RadioGroup
                        onValueChange={field.onChange}
                        defaultValue={field.value}
                        className="flex gap-4"
                      >
                        {Object.values(PaymentType).map((x) => (
                          <FormItem key={x} className="flex items-center">
                            <FormControl>
                              <RadioGroupItem value={x} />
                            </FormControl>
                            <FormLabel className="font-normal">{x}</FormLabel>
                          </FormItem>
                        ))}
                      </RadioGroup>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {/* ─── Rows: what was sold, and what came back ──────────── */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-lg font-semibold">Items</h3>
                  <p className="text-muted-foreground text-xs">
                    Enter the empties the customer handed back on the rent row
                    of the same product. For anything else, add a collect row.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => addRow(COLLECT)}
                    disabled={!selectedCustomerId}
                  >
                    <Plus className="mr-2 h-4 w-4" /> Collect empties
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => addRow(CommercialSaleType.RENT)}
                  >
                    <Plus className="mr-2 h-4 w-4" /> Add Item
                  </Button>
                </div>
              </div>

              {fields.length === 0 && (
                <p className="text-muted-foreground text-sm">
                  No rows yet. Add an item, or collect empties.
                </p>
              )}
              {form.formState.errors.items?.root?.message && (
                <p className="text-destructive text-sm">
                  {form.formState.errors.items.root.message}
                </p>
              )}
              {form.formState.errors.items?.message && (
                <p className="text-destructive text-sm">
                  {form.formState.errors.items.message}
                </p>
              )}

              {fields.map((field, index) => {
                const row = watchedItems?.[index];
                const isCollect = row?.saleType === COLLECT;
                const showEmpties = isCollect || takesEmpties(row?.saleType);
                // A Full row takes a deposit where a rent row counts empties
                const showDeposit = takesDeposit(row?.saleType);
                const qty = Number(row?.quantity) || 0;
                const price = Number(row?.salePrice) || 0;
                const lineDiscount = Number(row?.unitDiscount) || 0;
                const lineTotal = qty * (price - lineDiscount);
                const discountTooLarge = lineDiscount > 0 && lineDiscount > price;

                const productId = rowProduct(index);
                const held = heldOf(productId);
                const overCollected =
                  !!productId && (collectedByProduct.get(productId) ?? 0) > held;

                return (
                  <Card key={field.id} className="p-3 sm:p-4">
                    <div className={ROW_GRID}>
                      {/* Stock (or, for a collect row, the product) */}
                      {isCollect ? (
                        <FormField
                          control={form.control}
                          name={`items.${index}.productId`}
                          render={({ field: formField }) => (
                            <FormItem className="col-span-2 md:col-span-1">
                              <FormLabel>Product collected</FormLabel>
                              <Select
                                onValueChange={(v) => formField.onChange(Number(v))}
                                value={formField.value ? String(formField.value) : ""}
                              >
                                <FormControl>
                                  <SelectTrigger className="w-full">
                                    <SelectValue
                                      placeholder={
                                        collectable.length
                                          ? "Select product"
                                          : "Customer holds no cylinders"
                                      }
                                    />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  {collectable.map((p) => (
                                    <SelectItem key={p.productId} value={String(p.productId)}>
                                      {p.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      ) : (
                        <FormField
                          control={form.control}
                          name={`items.${index}.stockId`}
                          render={({ field: formField }) => {
                            // Searched in the full list so a batch that is no
                            // longer on hand still labels itself.
                            const selectedStock = stocks.find(
                              (s) => s.id === Number(formField.value),
                            );
                            return (
                              <FormItem className="col-span-2 md:col-span-1">
                                <FormLabel>Stock / Product</FormLabel>
                                <Select
                                  onValueChange={(val) => {
                                    formField.onChange(Number(val));
                                    // Auto-fill the rate: the product's sale
                                    // price, else the last rate this customer
                                    // (or anyone) was charged
                                    const stock = stocks.find(
                                      (s) => s.id === Number(val),
                                    );
                                    const rate = defaultRate(
                                      stock?.product?.salePrice,
                                      stock?.productId,
                                      rates,
                                    );
                                    if (rate !== undefined) {
                                      form.setValue(
                                        `items.${index}.salePrice`,
                                        rate,
                                        { shouldValidate: true },
                                      );
                                    }
                                  }}
                                  value={formField.value ? String(formField.value) : ""}
                                >
                                  <FormControl>
                                    <SelectTrigger className="w-full">
                                      <SelectValue placeholder="Select Stock">
                                        {selectedStock ? stockOptionLabel(selectedStock) : undefined}
                                      </SelectValue>
                                    </SelectTrigger>
                                  </FormControl>
                                  <SelectContent>
                                    {availableStocks.map((s) => (
                                      <SelectItem key={s.id} value={String(s.id)}>
                                        {stockOptionLabel(s)}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <FormMessage />
                              </FormItem>
                            );
                          }}
                        />
                      )}

                      {/* Rent, full or empties only; REFILL only on an old invoice */}
                      <FormField
                        control={form.control}
                        name={`items.${index}.saleType`}
                        render={({ field: formField }) => (
                          <FormItem>
                            <FormLabel>Type</FormLabel>
                            <Select
                              onValueChange={(v) => {
                                formField.onChange(v);
                                // The two boxes share a place on the row: what
                                // was typed in one must not stay behind it
                                if (!takesEmpties(v as never) && v !== COLLECT)
                                  form.setValue(`items.${index}.emptiesCollected`, "" as never);
                                if (!takesDeposit(v))
                                  form.setValue(`items.${index}.securityDeposit`, "" as never);
                              }}
                              value={formField.value}
                            >
                              <FormControl>
                                <SelectTrigger className="w-full">
                                  <SelectValue placeholder="Type" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                {saleTypeOptions(COMMERCIAL_ROW_TYPES, formField.value).map((t) => (
                                  <SelectItem key={t} value={t}>
                                    {rowTypeLabel(t)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {isCollect ? (
                        // Keeps the columns lined up with the sale rows
                        <div className="hidden md:col-span-3 md:block" />
                      ) : (
                        <>
                          {/* Quantity */}
                          <FormField
                            control={form.control}
                            name={`items.${index}.quantity`}
                            render={({ field: f }) => (
                              <FormItem>
                                <FormLabel>Qty</FormLabel>
                                <FormControl>
                                  <Input
                                    type="number"
                                    min={1}
                                    {...f}
                                    value={f.value ?? ""}
                                    onChange={(e) =>
                                      f.onChange(e.target.valueAsNumber || "")
                                    }
                                    placeholder="Qty"
                                  />
                                </FormControl>
                                <FormMessage />
                              </FormItem>
                            )}
                          />

                          {/* Rate */}
                          <FormField
                            control={form.control}
                            name={`items.${index}.salePrice`}
                            render={({ field: formField }) => (
                              <FormItem>
                                {/* A cylinder's full price typed here would
                                    count the deposit as a sale */}
                                <FormLabel>
                                  {showDeposit ? "Rate (₹, gas only)" : "Rate (₹)"}
                                </FormLabel>
                                <FormControl>
                                  <Input
                                    type="number"
                                    step="0.01"
                                    {...formField}
                                    value={formField.value ?? ""}
                                    onChange={(e) =>
                                      formField.onChange(
                                        Number.isNaN(e.target.valueAsNumber)
                                          ? ""
                                          : e.target.valueAsNumber,
                                      )
                                    }
                                    placeholder="Rate"
                                  />
                                </FormControl>
                                <FormMessage />
                              </FormItem>
                            )}
                          />

                          {/* Unit discount — the customer's rate, changeable per line */}
                          <FormField
                            control={form.control}
                            name={`items.${index}.unitDiscount`}
                            render={({ field: formField }) => (
                              <FormItem>
                                <FormLabel>Unit Disc. (₹)</FormLabel>
                                <FormControl>
                                  <Input
                                    type="number"
                                    step="0.01"
                                    min={0}
                                    {...formField}
                                    value={formField.value ?? ""}
                                    onChange={(e) =>
                                      formField.onChange(e.target.valueAsNumber || 0)
                                    }
                                    placeholder="₹ off each"
                                  />
                                </FormControl>
                                {discountTooLarge && (
                                  <p className="text-destructive text-xs">
                                    More than the rate
                                  </p>
                                )}
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                        </>
                      )}

                      {/* Empties collected of this row's product */}
                      {showEmpties ? (
                        <FormField
                          control={form.control}
                          name={`items.${index}.emptiesCollected`}
                          render={({ field: formField }) => (
                            <FormItem>
                              <FormLabel>Empties in</FormLabel>
                              <FormControl>
                                <Input
                                  type="number"
                                  min={0}
                                  inputMode="numeric"
                                  {...formField}
                                  value={formField.value ?? ""}
                                  onChange={(e) =>
                                    formField.onChange(e.target.valueAsNumber || "")
                                  }
                                  placeholder="0"
                                />
                              </FormControl>
                              {productId && selectedCustomerId ? (
                                <p
                                  className={
                                    overCollected
                                      ? "text-destructive text-xs"
                                      : "text-muted-foreground text-xs"
                                  }
                                >
                                  {overCollected ? `Only ${held} held` : `${held} held`}
                                </p>
                              ) : null}
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      ) : showDeposit ? (
                        <FormField
                          control={form.control}
                          name={`items.${index}.securityDeposit`}
                          render={({ field: formField }) => (
                            <FormItem className="max-md:col-span-2">
                              <FormLabel><DepositLabel /></FormLabel>
                              <FormControl>
                                <Input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  inputMode="decimal"
                                  {...formField}
                                  value={formField.value ?? ""}
                                  onChange={(e) =>
                                    formField.onChange(
                                      Number.isNaN(e.target.valueAsNumber)
                                        ? ""
                                        : e.target.valueAsNumber,
                                    )
                                  }
                                  placeholder="Per cylinder"
                                  aria-label="Security deposit (₹ each)"
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      ) : (
                        <div className="hidden md:block">
                          <p className="text-muted-foreground mb-1 text-xs">Empties in</p>
                          <p className="text-muted-foreground flex h-9 items-center text-xs">
                            Swapped
                          </p>
                        </div>
                      )}

                      {/* Line total and remove */}
                      <div className="col-span-2 flex items-end justify-between gap-2 border-t pt-2 md:col-span-1 md:justify-start md:border-0 md:pt-0">
                        <div className="md:mx-auto">
                          <p className="text-muted-foreground mb-1 text-xs">Total</p>
                          <p className="flex h-9 items-center text-sm font-medium tabular-nums">
                            {isCollect ? "—" : `₹${lineTotal.toFixed(2)}`}
                          </p>
                          <LineDeposit amount={lineDeposit(row ?? {})} />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => remove(index)}
                          aria-label="Remove row"
                        >
                          <Trash2 className="text-destructive h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>

            {previousDue !== undefined && balanceAfter !== undefined && (
              <div className="space-y-2 rounded-xl border p-4">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-4">
                  <div>
                    <dt className="text-muted-foreground text-xs">
                      {previousDue < 0 ? "Advance before this invoice" : "Due before this invoice"}
                    </dt>
                    <dd className="font-medium tabular-nums">
                      {inr(Math.abs(previousDue))}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">This invoice</dt>
                    <dd className="font-medium tabular-nums">{inr(toPay)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">Paid now</dt>
                    <dd className="font-medium tabular-nums">{inr(paidNow)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">
                      {balanceAfter < 0 ? "Advance after this invoice" : "Balance after this invoice"}
                    </dt>
                    <dd className="font-semibold tabular-nums">
                      {inr(Math.abs(balanceAfter))}
                    </dd>
                  </div>
                </dl>
                {beyondInvoice > 0 && (
                  <p className="text-muted-foreground text-xs">
                    {balanceAfter >= 0
                      ? `${inr(beyondInvoice)} of the payment goes toward the earlier due.`
                      : previousDue > 0
                        ? `${inr(beyondInvoice)} more than this invoice clears the earlier due of ${inr(previousDue)}; ${inr(-balanceAfter)} is kept as an advance for the next invoice.`
                        : `${inr(beyondInvoice)} more than this invoice is kept as an advance for the next invoice.`}
                  </p>
                )}
              </div>
            )}

            <FormSummary
              label={depositAmount > 0 ? "Total to pay" : "Invoice total"}
              amount={toPay}
              detail={
                <>
                  {depositAmount > 0 && (
                    <p>
                      Gas {inr(gasTotal)} + Deposit {inr(depositAmount)}
                    </p>
                  )}
                  {discountAmount > 0 && (
                    <p>
                      {inr(subtotal)} less {inr(discountAmount)} discount
                    </p>
                  )}
                </>
              }
            >
              <Button
                type="submit"
                disabled={!form.formState.isDirty}
                isLoading={isPending}
              >
                {isEditMode ? "Update Invoice" : "Create Invoice"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => window.history.back()}
              >
                Cancel
              </Button>
            </FormSummary>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
