import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { formatResponse } from "@/lib/response";
import * as ActivityService from "@/module/activity/activity.service";

// The log's person filter: everyone who has an entry
export async function GET() {
  return withAuth(async () => {
    const actors = await ActivityService.getActivityActors();
    return formatResponse({ data: actors });
  }, [PERMISSIONS.ACTIVITY_LOG_READ]);
}
