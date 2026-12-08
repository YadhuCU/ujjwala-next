import { NextRequest } from "next/server";
import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { formatResponse } from "@/lib/response";
import { SaleRateQuerySchema } from "@/module/sale-rate/sale-rate.payload.schema";
import * as SaleRateService from "@/module/sale-rate/sale-rate.service";

// The rate a sale form suggests when a product has no sale price set
export async function GET(req: NextRequest) {
  return withAuth(
    async () => {
      const query = SaleRateQuerySchema.parse(
        Object.fromEntries(req.nextUrl.searchParams),
      );
      const rates = await SaleRateService.getSuggestedRates(query);
      return formatResponse({ data: rates });
    },
    {
      anyOf: [
        PERMISSIONS.COMMERCIAL_SALE_CREATE,
        PERMISSIONS.ARB_SALE_CREATE,
        PERMISSIONS.DOMESTIC_SALE_CREATE,
      ],
    },
  );
}
