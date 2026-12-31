import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { formatResponse } from "@/lib/response";
import { DepositsHeldQuerySchema } from "@/module/security-deposit/security-deposit.payload.schema";
import * as SecurityDepositService from "@/module/security-deposit/security-deposit.service";

// Deposits still held, per cylinder size: one customer's, or — domestic sales
// name no customer — the agency's.
export async function GET(req: NextRequest) {
  return withAuth(async () => {
    const query = DepositsHeldQuerySchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    return formatResponse({
      data: await SecurityDepositService.getHeldDeposits(query),
    });
  }, [PERMISSIONS.SECURITY_DEPOSIT_READ]);
}
