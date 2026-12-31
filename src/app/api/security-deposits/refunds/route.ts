import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { formatResponse } from "@/lib/response";
import {
  CreateRefundSchema,
  RefundQuerySchema,
} from "@/module/security-deposit/security-deposit.payload.schema";
import * as SecurityDepositService from "@/module/security-deposit/security-deposit.service";
import {
  serializeRefund,
  serializeRefunds,
} from "@/module/security-deposit/security-deposit.serializer";

export async function GET(req: NextRequest) {
  return withAuth(async () => {
    const query = RefundQuerySchema.parse(
      Object.fromEntries(req.nextUrl.searchParams),
    );
    const { data, meta } = await SecurityDepositService.getRefunds(query);
    return formatResponse({ data: serializeRefunds(data), meta });
  }, [PERMISSIONS.SECURITY_DEPOSIT_READ]);
}

export async function POST(request: Request) {
  return withAuth(async ({ userId }) => {
    const data = CreateRefundSchema.parse(await request.json());
    const refund = await SecurityDepositService.createRefund(data, userId);

    return formatResponse({
      data: serializeRefund(refund),
      status: 201,
      message: "Deposit refunded successfully",
    });
  }, [PERMISSIONS.SECURITY_DEPOSIT_REFUND]);
}
