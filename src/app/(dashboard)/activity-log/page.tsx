"use client";

import { PageWrapper } from "@/components/page-wrapper";
import { ProtectedPage } from "@/components/protected-page";
import { PERMISSIONS } from "@/lib/permissions";
import { ActivityLogView } from "./components/activity-log-view";

export default function ActivityLogPage() {
  return (
    <ProtectedPage requiredPermission={PERMISSIONS.ACTIVITY_LOG_READ}>
      <PageWrapper
        title="Activity Log"
        description="Who created, edited or deleted what, and every sign-in."
      >
        <ActivityLogView />
      </PageWrapper>
    </ProtectedPage>
  );
}
