import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { formatResponse } from "@/lib/response";
import { ActivityLogQuerySchema } from "@/module/activity/activity.payload.schema";
import * as ActivityService from "@/module/activity/activity.service";
import { serializeActivityLog } from "@/module/activity/activity.serializer";

export async function GET(req: NextRequest) {
  return withAuth(async () => {
    const query = ActivityLogQuerySchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );

    const result = await ActivityService.getActivityLogs(query);

    return formatResponse({
      data: result.data.map(serializeActivityLog),
      meta: result.meta,
    });
  }, [PERMISSIONS.ACTIVITY_LOG_READ]);
}
