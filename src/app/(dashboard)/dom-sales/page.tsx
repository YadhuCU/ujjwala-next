"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import { PageWrapper } from "@/components/page-wrapper";
import { ProtectedPage } from "@/components/protected-page";
import { PERMISSIONS } from "@/lib/permissions";
import { SecurityDepositSource } from "@/generated/enums";
import { usePermission } from "@/hooks/use-permissions";
import { DepositRefundDialog } from "../_components/deposit-refund-dialog";
import { DomesticDepositRefunds } from "../_components/deposit-refunds-table";
import { DomSalesViewComponent } from "./components/dom-sale-view";

export default function DomSalesPage() {
  const { hasPermission } = usePermission();
  const canSeeDeposits = hasPermission(PERMISSIONS.SECURITY_DEPOSIT_READ);
  const canRefund =
    canSeeDeposits && hasPermission(PERMISSIONS.SECURITY_DEPOSIT_REFUND);

  return (
    <ProtectedPage requiredPermission={PERMISSIONS.DOMESTIC_SALE_READ}>
      <PageWrapper
        title="Domestic Sales"
        addButton={
          <div className="grid auto-cols-fr grid-flow-col gap-3 sm:ml-auto sm:flex">
            {canRefund && (
              <DepositRefundDialog source={SecurityDepositSource.DOMESTIC} />
            )}
            <Button asChild>
              <Link href="/dom-sales/add">
                <Plus className="w-4 h-4 mr-2" />
                Add Domestic Sale
              </Link>
            </Button>
          </div>
        }
      >
        <DomSalesViewComponent />
        {canSeeDeposits && <DomesticDepositRefunds />}
      </PageWrapper>
    </ProtectedPage>
  );
}
