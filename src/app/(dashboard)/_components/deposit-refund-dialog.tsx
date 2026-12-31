"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Resolver } from "react-hook-form";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, HandCoins } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { DepositSettlement, SecurityDepositSource } from "@/generated/enums";
import { useApiMutation } from "@/hooks/use-api";
import { queryKeys } from "@/lib/query-keys";
import {
  depositsHeldOptions,
  domSaleFieldStaffOptions,
} from "@/lib/query-options";
import {
  refundFormSchema,
  type RefundFormValues,
} from "@/module/security-deposit/security-deposit.form.schema";
import type { DepositHeldResponse } from "@/module/security-deposit/security-deposit.serializer";

const inr = (value: number) =>
  `₹${value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const SETTLEMENT_LABELS: Record<DepositSettlement, string> = {
  CASH: "Cash",
  CHEQUE: "Cheque",
  DUES: "Reduce what they owe",
};

type DepositRefundDialogProps =
  | {
      source: typeof SecurityDepositSource.COMMERCIAL;
      customerId: number;
      /** What the customer owes now; decides how a refund starts out. */
      pendingAmount: number;
    }
  | { source: typeof SecurityDepositSource.DOMESTIC };

/**
 * Gives a security deposit back when a Full cylinder is returned: the empty
 * goes into the godown, and the money to the customer. One dialog for both
 * kinds — a commercial deposit is one customer's and may come off what they
 * owe; a domestic one is handed over by a field staff member, in cash or by
 * cheque.
 */
export function DepositRefundDialog(props: DepositRefundDialogProps) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <HandCoins className="mr-2 h-4 w-4" />
          Refund deposit
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Refund security deposit</DialogTitle>
          <DialogDescription>
            For a Full cylinder that has come back. It goes into the godown as
            an empty.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted with the dialog, so it opens on today's figures each time */}
        {open && <RefundBody {...props} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RefundBody({
  onDone,
  ...props
}: DepositRefundDialogProps & { onDone: () => void }) {
  const customerId =
    props.source === SecurityDepositSource.COMMERCIAL
      ? props.customerId
      : undefined;
  const { data: held, isPending, isError } = useQuery({
    ...depositsHeldOptions(props.source, customerId),
    // A refund decides money: never start from a figure held in the cache
    staleTime: 0,
  });

  if (isPending) return <Skeleton className="h-40 w-full" />;
  if (isError)
    return (
      <p className="text-destructive text-sm">
        Could not load the deposits held. Close this and try again.
      </p>
    );
  if (held.length === 0)
    return (
      <p className="text-muted-foreground text-sm">
        No security deposit is held
        {props.source === SecurityDepositSource.COMMERCIAL
          ? " for this customer"
          : " on domestic sales"}
        .
      </p>
    );

  return <RefundForm {...props} held={held} onDone={onDone} />;
}

function RefundForm({
  held,
  onDone,
  ...props
}: DepositRefundDialogProps & {
  held: DepositHeldResponse[];
  onDone: () => void;
}) {
  const isDomestic = props.source === SecurityDepositSource.DOMESTIC;
  const owes =
    props.source === SecurityDepositSource.COMMERCIAL
      ? Math.max(props.pendingAmount, 0)
      : 0;

  const { data: fieldStaff = [] } = useQuery({
    ...domSaleFieldStaffOptions,
    enabled: isDomestic,
  });

  const only = held.length === 1 ? held[0] : undefined;
  const form = useForm<RefundFormValues>({
    resolver: zodResolver(
      refundFormSchema(isDomestic),
    ) as Resolver<RefundFormValues>,
    defaultValues: {
      productId: only?.productId,
      quantity: 1,
      unitAmount: only?.suggestedUnit ?? ("" as never),
      settlement: owes > 0 ? DepositSettlement.DUES : DepositSettlement.CASH,
      notes: "",
    },
  });

  // eslint-disable-next-line react-hooks/incompatible-library -- react-hook-form's watch() cannot be memoized; these values are display-only
  const values = form.watch();
  const chosen = held.find((h) => h.productId === values.productId);
  const quantity = Number(values.quantity) || 0;
  const amount =
    Math.round(quantity * (Number(values.unitAmount) || 0) * 100) / 100;
  // The server refuses both; saying so here saves the trip
  const tooMany = !!chosen && quantity > chosen.quantity;
  const tooMuch = !!chosen && amount > chosen.amount;
  const paysOut = values.settlement !== DepositSettlement.DUES;

  const refundMutation = useApiMutation({
    url: "/api/security-deposits/refunds",
    invalidateKeys: [
      queryKeys.securityDeposits.all,
      queryKeys.customerTxn.all,
      queryKeys.commercialSales.all,
      queryKeys.domSales.all,
    ],
    onSuccess: () => {
      toast.success("Deposit refunded");
      onDone();
    },
  });

  const handleSubmit = ({ fieldStaffId, ...rest }: RefundFormValues) =>
    refundMutation.mutate(
      props.source === SecurityDepositSource.COMMERCIAL
        ? { ...rest, source: props.source, customerId: props.customerId }
        : { ...rest, source: props.source, fieldStaffId },
    );

  const settlements = isDomestic
    ? [DepositSettlement.CASH, DepositSettlement.CHEQUE]
    : Object.values(DepositSettlement);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4">
        {isDomestic && (
          <FormField
            control={form.control}
            name="fieldStaffId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Field staff</FormLabel>
                <Select
                  onValueChange={(v) => field.onChange(Number(v))}
                  value={field.value ? String(field.value) : ""}
                >
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Who paid it back?" />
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
        )}

        <FormField
          control={form.control}
          name="productId"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Cylinder</FormLabel>
              <Select
                onValueChange={(v) => {
                  field.onChange(Number(v));
                  const picked = held.find((h) => h.productId === Number(v));
                  if (picked)
                    form.setValue("unitAmount", picked.suggestedUnit, {
                      shouldValidate: true,
                    });
                }}
                value={field.value ? String(field.value) : ""}
              >
                <FormControl>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select the cylinder" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {held.map((h) => (
                    <SelectItem key={h.productId} value={String(h.productId)}>
                      {h.productName} — {h.quantity} held, {inr(h.amount)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="grid grid-cols-2 items-start gap-3">
          <FormField
            control={form.control}
            name="quantity"
            render={({ field }) => (
              <FormItem>
                <FormLabel>How many came back</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={1}
                    max={chosen?.quantity}
                    inputMode="numeric"
                    {...field}
                    value={field.value ?? ""}
                    onChange={(e) =>
                      field.onChange(e.target.valueAsNumber || "")
                    }
                  />
                </FormControl>
                {tooMany && (
                  <p className="text-destructive text-xs">
                    A deposit is held for {chosen.quantity}
                  </p>
                )}
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="unitAmount"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Amount per cylinder (₹)</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    inputMode="decimal"
                    {...field}
                    value={field.value ?? ""}
                    onChange={(e) =>
                      field.onChange(
                        Number.isNaN(e.target.valueAsNumber)
                          ? ""
                          : e.target.valueAsNumber,
                      )
                    }
                  />
                </FormControl>
                {tooMuch && !tooMany && (
                  <p className="text-destructive text-xs">
                    Only {inr(chosen.amount)} is held
                  </p>
                )}
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <FormField
          control={form.control}
          name="settlement"
          render={({ field }) => (
            <FormItem className="space-y-3">
              <FormLabel>Paid back by</FormLabel>
              <FormControl>
                <RadioGroup
                  onValueChange={field.onChange}
                  value={field.value}
                  className="flex flex-wrap gap-x-4 gap-y-2"
                >
                  {settlements.map((settlement) => (
                    <FormItem key={settlement} className="flex items-center">
                      <FormControl>
                        <RadioGroupItem value={settlement} />
                      </FormControl>
                      <FormLabel className="font-normal">
                        {SETTLEMENT_LABELS[settlement]}
                      </FormLabel>
                    </FormItem>
                  ))}
                </RadioGroup>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {/* A warning, not a block: they may owe it for something else */}
        {owes > 0 && paysOut && (
          <Alert variant="warning">
            <AlertTriangle />
            <AlertDescription>
              This customer still owes {inr(owes)}, so they may not have paid
              this deposit yet. Handing over money leaves all of that owed. To
              take it off instead, choose “{SETTLEMENT_LABELS.DUES}”.
            </AlertDescription>
          </Alert>
        )}

        <FormField
          control={form.control}
          name="notes"
          render={({ field }) => (
            <FormItem>
              <FormLabel>
                {isDomestic ? "House or customer name" : "Notes"}
              </FormLabel>
              <FormControl>
                <Textarea
                  {...field}
                  value={field.value ?? ""}
                  placeholder={
                    isDomestic
                      ? "Whose cylinder came back"
                      : "Cheque number, condition of the cylinder, …"
                  }
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <Button
          type="submit"
          className="w-full"
          disabled={tooMany || tooMuch}
          isLoading={refundMutation.isPending}
        >
          Refund {inr(amount)}
        </Button>
      </form>
    </Form>
  );
}
