"use client";

import { PageWrapper } from "@/components/page-wrapper";
import { ProtectedPage } from "@/components/protected-page";
import { PERMISSIONS } from "@/lib/permissions";
import { FieldStaffReportView } from "./components/field-staff-report-view";

export default function Page() {
  return (
    // Either half of the scope pair: the office sees everyone, field staff
    // see their own day
    <ProtectedPage
      requiredPermission={[
        PERMISSIONS.REPORT_FIELD_STAFF_ALL,
        PERMISSIONS.REPORT_FIELD_STAFF_OWN,
      ]}
    >
      <PageWrapper
        title="Field Staff Report"
        description="Each field staff member's day: cylinders out, empties back, and the cash and cheques collected."
      >
        <FieldStaffReportView />
      </PageWrapper>
    </ProtectedPage>
  );
}
