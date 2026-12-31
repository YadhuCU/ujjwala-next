import { Prisma } from "@/generated/client";

export type CommercialSaleWithRelations = Prisma.CommercialSaleGetPayload<{
  include: {
    customer: true;
    items: {
      include: {
        product: true;
        stock: true;
      };
    };
    returns: { include: { product: true } };
    fieldStaff: { select: { id: true; name: true; username: true } };
  };
}>;

export function serializeCommercialSale(sale: CommercialSaleWithRelations) {
  return {
    ...sale,

    notes: sale.notes ?? undefined,

    // Superseded by each line's own rate; only invoices of 2026-11-27 carry it
    unitDiscount: sale.unitDiscount?.toNumber(),

    discount: sale.discount?.toNumber(),

    // Gas only; what the customer has to pay is this plus the deposit
    totalAmount: sale.totalAmount?.toNumber() ?? 0,

    depositAmount: sale.depositAmount.toNumber(),

    paidAmount: sale.paidAmount.toNumber(),

    customer: sale.customer ?? undefined,

    // Whose round it was
    fieldStaffId: sale.fieldStaffId ?? undefined,
    fieldStaff: sale.fieldStaff ?? undefined,

    items: sale.items.map((item) => ({
      ...item,

      productId: item.productId ?? undefined,

      stockId: item.stockId ?? undefined,

      salePrice: item.salePrice?.toNumber(),

      // Rupees off each cylinder on this line (absent before 2026-11-28)
      unitDiscount: item.unitDiscount?.toNumber(),

      netTotal: item.netTotal?.toNumber(),

      // Rupees per cylinder, SALE lines only
      securityDeposit: item.securityDeposit?.toNumber(),

      product: item.product ?? undefined,

      stock: item.stock ?? undefined,

      // Cylinders still with the customer for this line (RENT lines only)
      cylindersOutstanding: item.cylindersDispatched - item.cylindersReturned,
    })),

    // Cylinders collected from the customer while this invoice was written.
    // Not tied to a line: they came off the customer's overall holding.
    returns: sale.returns.map((row) => ({
      id: row.id,
      productId: row.productId,
      quantity: row.quantity,
      product: row.product ?? undefined,
    })),
  };
}

export function serializeCommercialSales(sales: CommercialSaleWithRelations[]) {
  return sales.map(serializeCommercialSale);
}

export type CommercialSaleResponse = ReturnType<typeof serializeCommercialSale>;
