import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { formatResponse } from "@/lib/response";
import * as SecurityDepositService from "@/module/security-deposit/security-deposit.service";
import { serializeRefund } from "@/module/security-deposit/security-deposit.serializer";

type Props = {
  params: Promise<{ id: string }>;
};

// Nothing is deleted — this reverses the refund: the deposit, the money and
// the empty go back to where they were, each with its own ledger row.
export async function DELETE(_req: NextRequest, { params }: Props) {
  return withAuth(async ({ userId }) => {
    const { id } = await params;
    const refund = await SecurityDepositService.reverseRefund(Number(id), userId);
    return formatResponse({
      data: serializeRefund(refund),
      message: "Deposit refund reversed",
    });
  }, [PERMISSIONS.SECURITY_DEPOSIT_REFUND]);
}
