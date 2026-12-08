import { NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { FieldStaffReportQuerySchema } from "@/module/report/report.payload.schema";
import * as ReportService from "@/module/report/report.service";

// Its own scope pair: the office sees every field staff, field staff their own
export async function GET(req: NextRequest) {
  return withAuth(
    async (actor) => {
      const query = FieldStaffReportQuerySchema.parse(
        Object.fromEntries(req.nextUrl.searchParams),
      );
      const report = await ReportService.getFieldStaffReport(query, actor);
      return NextResponse.json(report);
    },
    {
      anyOf: [
        PERMISSIONS.REPORT_FIELD_STAFF_ALL,
        PERMISSIONS.REPORT_FIELD_STAFF_OWN,
      ],
    },
  );
}
