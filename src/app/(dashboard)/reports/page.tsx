"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PageWrapper } from "@/components/page-wrapper";
import { ProtectedPage } from "@/components/protected-page";
import { usePermission } from "@/hooks/use-permissions";
import { PERMISSIONS, type Permission } from "@/lib/permissions";

// The sidebar has always linked /reports, but no page lived here. A report with
// a permission of its own only shows to those who hold it.
const REPORTS: {
  title: string;
  href: string;
  description: string;
  /** Any one of these shows it */
  permission?: Permission | Permission[];
}[] = [
  {
    title: "Commercial Sale Report",
    href: "/reports/commercial-sale",
    description: "Rentals and outright sales, with cylinders still outstanding.",
  },
  {
    title: "Domestic Sale Report",
    href: "/reports/dom-sale",
    description: "Field staff rounds: refills and outright sales.",
  },
  {
    title: "ARB Sale Report",
    href: "/reports/arb-sale",
    description: "Bulk gas and accessories.",
  },
  {
    title: "Field Staff Report",
    href: "/reports/field-staff",
    description:
      "Each field staff member's day: cylinders out, empties back, cash and cheques collected.",
    permission: [
      PERMISSIONS.REPORT_FIELD_STAFF_ALL,
      PERMISSIONS.REPORT_FIELD_STAFF_OWN,
    ],
  },
  {
    title: "Product Wise Report",
    href: "/reports/product-wise",
    description:
      "Opening stock, purchases, sales, adjustments and closing stock per product.",
    permission: PERMISSIONS.REPORT_PRODUCT_WISE,
  },
  {
    title: "Customer Wise Report",
    href: "/reports/customer-wise",
    description:
      "Each customer's cylinders held and taken back, sales, receipts and balance.",
    permission: PERMISSIONS.REPORT_CUSTOMER_WISE,
  },
  {
    title: "Profit Report",
    href: "/reports/profit",
    description:
      "Sales, cost and gross profit by category (Commercial, Domestic, ARB) or by item.",
    permission: PERMISSIONS.REPORT_PROFIT,
  },
  {
    title: "Expense Report",
    href: "/reports/expense",
    description: "Spending over a date range.",
  },
  {
    title: "Purchase Report",
    href: "/reports/purchase",
    description: "Deliveries from vendors, by invoice.",
  },
];

// Anyone who can open at least one report
const REPORTS_PAGE_PERMISSIONS: Permission[] = [
  PERMISSIONS.REPORT_READ,
  PERMISSIONS.REPORT_FIELD_STAFF_ALL,
  PERMISSIONS.REPORT_FIELD_STAFF_OWN,
];

export default function ReportsPage() {
  const { hasPermission, hasAnyPermission } = usePermission();
  const visible = REPORTS.filter(
    (report) =>
      // The general reports need report.read; one with its own permission
      // needs only that — field staff see their report without the rest
      report.permission
        ? hasAnyPermission([report.permission].flat())
        : hasPermission(PERMISSIONS.REPORT_READ),
  );

  return (
    <ProtectedPage requiredPermission={REPORTS_PAGE_PERMISSIONS}>
      <PageWrapper
        title="Reports"
        description="Each report covers a date range and can be exported to Excel or PDF."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((report) => (
            <Link key={report.href} href={report.href} className="group">
              <Card className="hover:border-primary/50 h-full transition-colors">
                <CardHeader>
                  <CardTitle className="flex items-center justify-between gap-2 text-base">
                    {report.title}
                    <ArrowRight className="text-muted-foreground group-hover:text-primary h-4 w-4 shrink-0 transition-colors" />
                  </CardTitle>
                  <CardDescription>{report.description}</CardDescription>
                </CardHeader>
              </Card>
            </Link>
          ))}
        </div>
      </PageWrapper>
    </ProtectedPage>
  );
}
