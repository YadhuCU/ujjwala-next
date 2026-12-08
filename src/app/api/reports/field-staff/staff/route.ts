import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { formatResponse } from "@/lib/response";
import * as ReportService from "@/module/report/report.service";

// The report's staff filter. Only someone who sees every field staff picks
// one — and it does not need user.read, which the office usually lacks.
export async function GET() {
  return withAuth(async () => {
    const staff = await ReportService.getFieldStaffOptions();
    return formatResponse({ data: staff });
  }, [PERMISSIONS.REPORT_FIELD_STAFF_ALL]);
}
