import { withAuth } from "@/lib/api-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { formatResponse } from "@/lib/response";
import * as CommercialSaleService from "@/module/commercial-sale/commercial-sale.service";

// The commercial invoice form's field staff dropdown. Only someone who records
// invoices for other people needs the list — and it does not need user.read,
// which the office usually lacks.
export async function GET() {
  return withAuth(async () => {
    const staff = await CommercialSaleService.getFieldStaff();
    return formatResponse({ data: staff });
  }, [
    PERMISSIONS.COMMERCIAL_SALE_CREATE,
    PERMISSIONS.COMMERCIAL_SALE_RECORD_FOR_OTHERS,
  ]);
}
