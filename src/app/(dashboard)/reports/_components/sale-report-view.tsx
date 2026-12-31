"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { toSaleLinesWithEmpties } from "@/module/report/report.lines";
import { COLLECT_ONLY } from "@/lib/sale-empties";
import { saleTypeLabel } from "@/lib/sale-types";
import { TwoLines } from "@/components/two-lines";
import { lineDeposit } from "@/module/security-deposit/security-deposit.rules";
import { useCustomers, useUsers } from "@/hooks/use-api";
import { usePermission } from "@/hooks/use-permissions";
import { PERMISSIONS } from "@/lib/permissions";
import { api } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-keys";
import type { SaleReportParams } from "@/lib/query-options";
import type { SaleReportResponse } from "@/module/report/report.serializer";
import {
  ReportFilterCard,
  ReportSelectFilter,
} from "./report-filter-card";
import {
  ReportResults,
  ReportSummary,
  type ReportColumn,
} from "./report-results";
import {
  formatCurrency,
  REPORT_PAGE_LIMIT,
  useReportFilters,
} from "./use-report-filters";


export type SaleReportKind = "dom" | "arb" | "commercial";

// One fetcher and one query key per kind — the rest of the report is identical
const FETCHERS: Record<
  SaleReportKind,
  (params: SaleReportParams) => Promise<SaleReportResponse>
> = {
  dom: api.getDomSaleReport,
  arb: api.getArbSaleReport,
  commercial: api.getCommercialSaleReport,
};

const KEYS: Record<SaleReportKind, (params: object) => readonly unknown[]> = {
  dom: queryKeys.domSaleReport.list,
  arb: queryKeys.arbSaleReport.list,
  commercial: queryKeys.commercialSaleReport.list,
};

const EXPORTS = {
  dom: api.exportDomSaleReport,
  arb: api.exportArbSaleReport,
  commercial: api.exportCommercialSaleReport,
} as const;

const ALL = "all";

/**
 * Domestic, ARB and commercial reports are the same report over different
 * models — only the type, empties and custody columns differ, so they share
 * this view.
 */
export function SaleReportView({ kind }: { kind: SaleReportKind }) {
  const filters = useReportFilters();
  // The staff drill-down only means something to someone who can see the
  // whole agency; the service ignores a staffId sent by anyone else.
  const { hasPermission } = usePermission();
  const canFilterByStaff = hasPermission(PERMISSIONS.REPORT_READ_ALL);

  const [customerId, setCustomerId] = useState(ALL);
  const [staffId, setStaffId] = useState(ALL);

  const { data: customers } = useCustomers();
  const { data: staffUsers = [] } = useUsers();

  const params: SaleReportParams = {
    from: filters.fromDate,
    to: filters.toDate,
    customerId: customerId !== ALL && kind !== "dom" ? customerId : undefined,
    staffId: staffId !== ALL ? staffId : undefined,
    page: filters.page,
    limit: REPORT_PAGE_LIMIT,
  };

  const { data: report, isLoading, isFetching } = useQuery({
    queryKey: KEYS[kind](params),
    queryFn: () => FETCHERS[kind](params),
    enabled: filters.searchTriggered,
  });

  // One row per item sold, so item, quantity and type each get a column, plus
  // one per product that was only collected. The export goes through the same
  // expansion, so the file matches the screen.
  const rows = toSaleLinesWithEmpties(report?.data ?? []);
  const showCustody = kind === "commercial";
  // A domestic sale is a field staff member's round, with no customer
  const isDomestic = kind === "dom";
  // Dom and commercial lines have a sale type; an ARB line has none.
  const showType = kind !== "arb";

  type Line = (typeof rows)[number];

  // Money that belongs to the invoice is shown on its first line only, so a
  // column of totals still adds up instead of counting an invoice per item.
  const onFirst = (line: Line, node: React.ReactNode) =>
    line.first ? node : null;

  const columns: ReportColumn<Line>[] = [
    // The date sits under the number and the batch under the item: on screen
    // that keeps quantity and empties in view. The export has them apart.
    {
      header: "Tr No",
      cell: (l) => (
        <TwoLines
          main={l.sale.trNo ?? "—"}
          sub={new Date(l.sale.createdAt).toLocaleDateString("en-IN")}
        />
      ),
    },
    isDomestic
      ? { header: "Field staff", cell: (l) => l.sale.fieldStaff?.name ?? "—" }
      : { header: "Customer", cell: (l) => l.sale.customer?.name ?? "—" },
    // On a domestic sale this is whoever typed it in — often the office
    {
      header: isDomestic ? "Entered by" : "Staff",
      cell: (l) => l.sale.createdBy?.name ?? "—",
    },
    {
      header: "Item",
      cell: (l) => (
        <TwoLines
          main={
            l.item?.product?.name ??
            // Nothing of this product was sold: its empties were only collected
            l.collected?.product?.name ?? (
              <span className="text-muted-foreground">Collection only</span>
            )
          }
          sub={l.item?.stock?.batchNo}
        />
      ),
    },
    ...(showType
      ? [
          {
            header: "Type",
            cell: (l: Line) =>
              l.item?.saleType ? (
                <Badge variant="outline">{saleTypeLabel(l.item.saleType)}</Badge>
              ) : l.collected ? (
                <Badge variant="secondary">{COLLECT_ONLY}</Badge>
              ) : (
                "—"
              ),
          },
        ]
      : []),
    {
      header: "Qty",
      align: "right",
      cell: (l) => (l.item ? l.item.quantity : "—"),
    },
    // Everything that came back on the visit: collected on the invoice,
    // returned against the line later, and the empty each refill swaps in
    ...(showType
      ? [
          {
            header: "Empties taken",
            align: "right" as const,
            cell: (l: Line) => (l.empties > 0 ? l.empties : "—"),
          },
        ]
      : []),
    // What the customer holds of this size once the invoice was done — not
    // the line's own rentals, which ignore empties collected elsewhere
    ...(showCustody
      ? [
          {
            header: "With Customer",
            align: "right" as const,
            cell: (l: Line) =>
              l.withCustomer === undefined ? (
                "—"
              ) : (
                <Badge variant="outline">{l.withCustomer}</Badge>
              ),
          },
        ]
      : []),
    {
      header: "Discount",
      align: "right",
      cell: (l) =>
        onFirst(l, l.sale.discount ? formatCurrency(l.sale.discount) : "—"),
    },
    // The line's own, unlike the invoice's money around it. Total stays the
    // gas alone, so what was paid can come to more than it
    ...(showType
      ? [
          {
            header: "Deposit",
            align: "right" as const,
            cell: (l: Line) => {
              const deposit = lineDeposit(l.item ?? {});
              return deposit > 0 ? formatCurrency(deposit) : "—";
            },
          },
        ]
      : []),
    {
      header: "Paid",
      align: "right",
      cell: (l) => onFirst(l, formatCurrency(l.sale.paidAmount)),
    },
    {
      header: "Total",
      align: "right",
      cell: (l) =>
        onFirst(
          l,
          <span className="font-semibold">
            {formatCurrency(l.sale.totalAmount)}
          </span>,
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <ReportFilterCard filters={filters}>
        {!isDomestic && (
          <ReportSelectFilter
            label="Customer"
            value={customerId}
            onChange={setCustomerId}
            options={customers}
          />
        )}
        {canFilterByStaff && (
          <ReportSelectFilter
            label={isDomestic ? "Field staff" : "Staff"}
            value={staffId}
            onChange={setStaffId}
            options={staffUsers}
            allLabel="All Staff"
          />
        )}
      </ReportFilterCard>

      {filters.searchTriggered && (
        <>
          <ReportSummary
            isLoading={isLoading}
            tiles={[
              {
                title: "Total Invoices",
                value: report?.summary.invoiceCount,
              },
              {
                title: "Total Amount",
                value: report?.summary.totalSubtotal,
                format: formatCurrency,
              },
              {
                title: "Total Discount",
                value: report?.summary.totalDiscount,
                format: formatCurrency,
              },
              {
                title: "Net Total",
                value: report?.summary.totalNetTotal,
                format: formatCurrency,
                highlight: true,
              },
              ...(showType
                ? [
                    {
                      title: "Security Deposits",
                      value: report?.summary.totalDeposit,
                      format: formatCurrency,
                    },
                  ]
                : []),
            ]}
          />

          <ReportResults
            columns={columns}
            rows={rows}
            rowKey={(line) => `${line.sale.id}-${line.index}`}
            countNoun="invoices"
            pagination={report?.pagination}
            isLoading={isLoading}
            isFetching={isFetching}
            onPageChange={filters.setPage}
            onExport={(format) =>
              EXPORTS[kind]({
                from: filters.fromDate,
                to: filters.toDate,
                customerId: customerId !== ALL ? customerId : undefined,
                staffId: staffId !== ALL ? staffId : undefined,
                format,
              })
            }
          />

          {showType && (
            <p className="text-muted-foreground text-xs">
              Total is the gas, after discount. A security deposit is not a
              sale, so it has its own column and is in no total; Paid covers
              both.
            </p>
          )}
        </>
      )}
    </div>
  );
}
