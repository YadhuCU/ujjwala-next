"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePermission } from "@/hooks/use-permissions";
import { api } from "@/lib/api-client";
import { PERMISSIONS } from "@/lib/permissions";
import {
  fieldStaffReportOptions,
  fieldStaffReportStaffOptions,
} from "@/lib/query-options";
import {
  FIELD_STAFF_CATEGORY_LABEL,
  type FieldStaffDay,
  type FieldStaffLine,
} from "@/module/report/report.field-staff";
import { Badge } from "@/components/ui/badge";
import {
  ReportFilterCard,
  ReportSelectFilter,
} from "../../_components/report-filter-card";
import {
  ReportResults,
  ReportSummary,
  type ReportColumn,
} from "../../_components/report-results";
import { formatCurrency, useReportFilters } from "../../_components/use-report-filters";

const ALL = "all";

export function FieldStaffReportView() {
  const filters = useReportFilters();
  const { hasPermission } = usePermission();
  // Only someone who sees every field staff picks one; the rest see their own
  const canPickStaff = hasPermission(PERMISSIONS.REPORT_FIELD_STAFF_ALL);
  const [staffId, setStaffId] = useState(ALL);

  const { data: staff } = useQuery({
    ...fieldStaffReportStaffOptions(),
    enabled: canPickStaff,
  });

  const params = {
    from: filters.fromDate,
    to: filters.toDate,
    staffId: canPickStaff && staffId !== ALL ? staffId : undefined,
  };

  const { data: report, isLoading, isFetching } = useQuery({
    ...fieldStaffReportOptions(params),
    enabled: filters.searchTriggered,
  });

  // One row per staff per day; each product they handled is a line beside the
  // day's own cells, so a day reads as one group
  const count = (value: number) => (value ? value : "—");
  const none = () => null;

  const columns: ReportColumn<FieldStaffDay, FieldStaffLine>[] = [
    {
      header: "Date",
      merge: true,
      cell: (d) => new Date(`${d.day}T00:00:00`).toLocaleDateString("en-IN"),
    },
    { header: "Field Staff", merge: true, cell: (d) => d.staffName },
    { header: "Product", cell: none, sub: (l) => l.productName },
    {
      header: "Type",
      cell: none,
      sub: (l) => <Badge variant="outline">{FIELD_STAFF_CATEGORY_LABEL[l.category]}</Badge>,
    },
    { header: "Rent", align: "right", cell: none, sub: (l) => count(l.rent) },
    { header: "Full", align: "right", cell: none, sub: (l) => count(l.sale) },
    { header: "Refill", align: "right", cell: none, sub: (l) => count(l.refill) },
    {
      header: "Empties In",
      align: "right",
      cell: none,
      sub: (l) => count(l.emptiesIn),
    },
    { header: "Invoices", align: "right", merge: true, cell: (d) => d.invoices },
    {
      header: "Deposits",
      align: "right",
      merge: true,
      cell: (d) => (d.deposits ? formatCurrency(d.deposits) : "—"),
    },
    {
      header: "Refunds",
      align: "right",
      merge: true,
      cell: (d) => (d.refunds ? formatCurrency(d.refunds) : "—"),
    },
    { header: "Cash", align: "right", merge: true, cell: (d) => formatCurrency(d.cash) },
    {
      header: "Cheque",
      align: "right",
      merge: true,
      cell: (d) => formatCurrency(d.cheque),
    },
    {
      header: "Total Collected",
      align: "right",
      merge: true,
      cell: (d) => <span className="font-semibold">{formatCurrency(d.total)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <ReportFilterCard filters={filters}>
        {canPickStaff && (
          <ReportSelectFilter
            label="Field Staff"
            value={staffId}
            onChange={setStaffId}
            options={staff ?? []}
            allLabel="All staff"
          />
        )}
      </ReportFilterCard>

      {filters.searchTriggered && (
        <>
          <ReportSummary
            isLoading={isLoading}
            tiles={[
              { title: "Cylinders Out", value: report?.summary.cylindersOut },
              { title: "Empties In", value: report?.summary.emptiesIn },
              { title: "Deposits", value: report?.summary.deposits, format: formatCurrency },
              { title: "Refunds", value: report?.summary.refunds, format: formatCurrency },
              { title: "Cash", value: report?.summary.cash, format: formatCurrency },
              {
                title: "Total Collected",
                value: report?.summary.total,
                format: formatCurrency,
                highlight: true,
              },
            ]}
          />

          <ReportResults
            columns={columns}
            rows={report?.data ?? []}
            rowKey={(d) => `${d.day}-${d.staffId}`}
            lines={(d) => d.lines}
            subRowKey={(l) => `${l.category}-${l.productId}`}
            countNoun="staff days"
            pagination={report?.pagination}
            isLoading={isLoading}
            isFetching={isFetching}
            onPageChange={filters.setPage}
            onExport={(format) => api.exportFieldStaffReport({ ...params, format })}
          />

          <p className="text-muted-foreground text-xs">
            Deposits are the security deposits on the day&apos;s Full cylinders.
            Refunds are deposits handed back in cash or by cheque. Cash, Cheque
            and Total Collected are what is left after refunds, so a day of
            refunds alone is below zero.
          </p>
        </>
      )}
    </div>
  );
}
