import { Prisma } from "@/generated/client";

export type DomSaleWithRelations = Prisma.DomSaleGetPayload<{
  include: {
    customer: true;
    fieldStaff: { select: { id: true; name: true; username: true } };
    items: {
      include: {
        product: true;
        stock: true;
      };
    };
  };
}>;

export function serializeDomSale(sale: DomSaleWithRelations) {
  return {
    ...sale,

    notes: sale.notes ?? undefined,

    discount: sale.discount?.toNumber(),

    // Gas only; what was collected is this plus the deposit
    totalAmount: sale.totalAmount.toNumber(),

    depositAmount: sale.depositAmount.toNumber(),

    paidAmount: sale.paidAmount.toNumber(),

    // Only sales from before domestic moved to field staff have one
    customer: sale.customer ?? undefined,

    fieldStaffId: sale.fieldStaffId ?? undefined,

    fieldStaff: sale.fieldStaff ?? undefined,

    items: sale.items.map((item) => ({
      ...item,

      productId: item.productId ?? undefined,

      stockId: item.stockId,

      salePrice: item.salePrice?.toNumber(),

      netTotal: item.netTotal?.toNumber(),

      // Rupees per cylinder, SALE lines only
      securityDeposit: item.securityDeposit?.toNumber(),

      product: item.product ?? undefined,

      stock: item.stock ?? undefined,
    })),
  };
}

export function serializeDomSales(sales: DomSaleWithRelations[]) {
  return sales.map(serializeDomSale);
}

export type DomSaleResponse = ReturnType<typeof serializeDomSale>;
