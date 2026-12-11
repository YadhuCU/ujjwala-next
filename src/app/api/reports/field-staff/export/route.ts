import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import {
  ExportFormatSchema,
  FieldStaffReportQuerySchema,
} from "@/module/report/report.payload.schema";
import * as ReportService from "@/module/report/report.service";
import {
  buildExportResponse,
  fieldStaffExportColumns,
  toFieldStaffLines,
} from "@/module/report/report.export";
import { formatBusinessDateTime } from "@/lib/business-day";

export async function GET(req: NextRequest) {
  return withAuth(
    async (actor) => {
      const params = Object.fromEntries(req.nextUrl.searchParams);
      const query = FieldStaffReportQuerySchema.parse(params);
      const format = ExportFormatSchema.parse(params.format ?? "excel");

      const { data, summary } = await ReportService.getFieldStaffReport(query, actor);
      const staffName = query.staffId
        ? (data.find((d) => d.staffId === query.staffId)?.staffName ?? `#${query.staffId}`)
        : "All";

      return buildExportResponse({
        format,
        title: "FIELD STAFF DAILY REPORT",
        filenameBase: "field_staff_report",
        meta: [
          `Date Range: ${params.from} to ${params.to}`,
          `Field Staff: ${staffName}`,
          `Generated: ${formatBusinessDateTime(new Date())}`,
          `Cylinders Out: ${summary.cylindersOut}`,
          `Empties In: ${summary.emptiesIn}`,
          `Cash: ${summary.cash.toFixed(2)}`,
          `Cheque: ${summary.cheque.toFixed(2)}`,
          `Total Collected: ${summary.total.toFixed(2)}`,
        ],
        columns: fieldStaffExportColumns(),
        rows: toFieldStaffLines(data),
      });
    },
    // Export, plus either half of the scope pair — which the service checks
    // itself, refusing a user with neither
    [PERMISSIONS.REPORT_EXPORT],
  );
}
