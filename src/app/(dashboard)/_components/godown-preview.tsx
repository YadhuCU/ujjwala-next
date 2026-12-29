"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, Users, Warehouse } from "lucide-react";
import { CylinderImage } from "@/components/cylinder-image";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { dashboardCylindersOptions } from "@/lib/query-options";
import { usePermission } from "@/hooks/use-permissions";
import { PERMISSIONS } from "@/lib/permissions";
import {
  FEATURED_WEIGHT_KG,
  splitFeatured,
} from "@/module/dashboard/dashboard.featured";

/**
 * The first thing on the dashboard: where the agency's commercial cylinders
 * are — the ones it rents out and has to get back. The 19 kg, which is most of
 * what it sells, gets the large tiles; the other sizes and the total follow in
 * one small table. Unlike the rest of the dashboard this is not scoped to the
 * person looking: the godown holds what it holds, whoever is asking.
 */
export function GodownPreview() {
  const { data, isLoading } = useQuery(dashboardCylindersOptions);
  // The card is its own grant; the full godown page is the stock permission
  const { hasPermission } = usePermission();
  const canOpenGodown = hasPermission(PERMISSIONS.STOCK_READ);

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <Skeleton className="h-5 w-32" />
        </CardHeader>
        <CardContent className="space-y-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-8 w-full" />
          ))}
        </CardContent>
      </Card>
    );
  }

  if (!data) return null;

  const { rows, totals } = data;
  const owned = totals.filledQty + totals.emptyQty + totals.withCustomers;
  const { featured, isMainSize, others } = splitFeatured(rows);
  const featuredOwned = featured
    ? featured.filledQty + featured.emptyQty + featured.withCustomers
    : 0;

  // A hard cap, so the dashboard below stays reachable however many sizes exist
  const PREVIEW_ROWS = 5;
  const shown = others.slice(0, PREVIEW_ROWS);
  const hidden = others.length - shown.length;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 pb-3">
        <div>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <Warehouse className="text-primary h-5 w-5" />
            {isMainSize
              ? `${FEATURED_WEIGHT_KG} kg cylinders`
              : (featured?.productName ?? "Cylinder position")}
            {isMainSize && <Badge variant="secondary">Main product</Badge>}
          </CardTitle>
          <CardDescription>
            {featured
              ? `${featuredOwned} owned — in the godown and with customers`
              : "Commercial cylinders in the godown and with customers"}
          </CardDescription>
        </div>
        {canOpenGodown && (
          <Button variant="ghost" size="sm" asChild>
            <Link href="/godown" className="text-xs">
              Full view <ArrowUpRight className="ml-1 h-3 w-3" />
            </Link>
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-5">
        {/* The three places a cylinder can be, for the size asked about most */}
        {featured && (
          <div className="grid gap-3 xl:grid-cols-3">
            <StockTile
              label="Filled"
              value={featured.filledQty}
              unit="in godown"
              note={
                featured.filledQty > 0 ? (
                  <Badge variant="success">Ready for delivery</Badge>
                ) : (
                  <Badge variant="warning">None on hand</Badge>
                )
              }
              image
            />
            <StockTile
              label="Empty"
              value={featured.emptyQty}
              unit="in godown"
              note={<span className="text-muted-foreground text-xs">Awaiting refill</span>}
              image
              muted
            />
            <StockTile
              label="With customers"
              value={featured.withCustomers}
              unit="out on rent"
              note={<span className="text-muted-foreground text-xs">Commercial custody</span>}
            />
          </div>
        )}

        {totals.outOfSync > 0 && canOpenGodown && (
          <Link
            href="/godown"
            className="border-destructive/40 bg-destructive/5 text-destructive flex items-center gap-2 rounded border px-3 py-2 text-sm"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {totals.outOfSync} product
            {totals.outOfSync === 1 ? "" : "s"} no longer match the cylinder
            ledger — open the godown to see which.
          </Link>
        )}

        {!featured && (
          <p className="text-muted-foreground text-sm">
            {rows.length === 0
              ? "No commercial products yet. They appear here once they exist."
              : "No commercial cylinders on hand or with customers yet."}
          </p>
        )}

        {/* With nothing but the featured size, a total would only repeat it */}
        {shown.length > 0 && (
          <table className="w-full border-t text-sm tabular-nums">
            <thead className="text-muted-foreground text-xs">
              <tr>
                <th className="py-2 text-left font-medium">Other sizes</th>
                <th className="w-16 py-2 text-right font-medium sm:w-28">Filled</th>
                <th className="w-16 py-2 text-right font-medium sm:w-28">Empty</th>
                <th className="w-20 py-2 text-right font-medium sm:w-36">
                  With customers
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y border-y">
              {shown.map((row) => (
                <tr key={row.productId}>
                  <td className="py-2 pr-2">{row.productName}</td>
                  <td className="py-2 text-right">{row.filledQty}</td>
                  <td className="py-2 text-right">{row.emptyQty}</td>
                  <td className="py-2 text-right">{row.withCustomers}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-semibold">
              <tr>
                <td className="py-2 pr-2">
                  All commercial{" "}
                  <span className="text-muted-foreground font-normal">
                    ({owned} owned)
                  </span>
                </td>
                <td className="py-2 text-right">{totals.filledQty}</td>
                <td className="py-2 text-right">{totals.emptyQty}</td>
                <td className="py-2 text-right">{totals.withCustomers}</td>
              </tr>
            </tfoot>
          </table>
        )}

        {hidden > 0 && canOpenGodown && (
          <Link
            href="/godown"
            className="text-muted-foreground hover:text-foreground block text-sm"
          >
            +{hidden} more size{hidden === 1 ? "" : "s"}
          </Link>
        )}
      </CardContent>
    </Card>
  );
}

function StockTile({
  label,
  value,
  unit,
  note,
  image = false,
  muted = false,
}: {
  label: string;
  value: number;
  unit: string;
  note: React.ReactNode;
  /** The cylinder photo; without it, a plain icon tile (nothing to picture) */
  image?: boolean;
  /** An empty reads quieter than a filled one */
  muted?: boolean;
}) {
  return (
    <div className="flex items-center gap-4 rounded-xl border p-3 sm:p-4">
      {image ? (
        // Always the single cylinder — one picture per count, never the group
        <CylinderImage
          kind="single"
          empty={muted}
          sizes="60px"
          className="h-[70px] w-[52px] shrink-0"
        />
      ) : (
        <span className="bg-secondary text-secondary-foreground grid h-11 w-11 shrink-0 place-items-center rounded-lg">
          <Users aria-hidden className="h-5 w-5" />
        </span>
      )}
      <div className="min-w-0 space-y-1">
        <p className="text-[13px] font-semibold">{label}</p>
        <p className="text-2xl leading-none font-bold tracking-tight tabular-nums">
          {value}{" "}
          <span className="text-muted-foreground text-xs font-normal tracking-normal">
            {unit}
          </span>
        </p>
        {note}
      </div>
    </div>
  );
}
