import { beforeEach, describe, expect, it } from "vitest";
import { PaymentType, ProductType } from "@/generated/client";
import { makeCustomer, makeProduct, makeStock, makeUser } from "@/test/factories";
import * as ArbSaleService from "@/module/arb-sale/arb-sale.service";
import * as SaleRateService from "./sale-rate.service";

let userId: number;
let productId: number;
let stockId: number;

beforeEach(async () => {
  userId = (await makeUser()).id;
  const product = await makeProduct(ProductType.ARB);
  productId = product.id;
  stockId = (await makeStock(productId, 100)).id;
});

async function sell(customerId: number, salePrice: number) {
  return ArbSaleService.createArbSale(
    {
      customerId,
      paymentType: PaymentType.CASH,
      paidAmount: 0,
      discount: undefined,
      notes: undefined,
      items: [{ stockId, quantity: 1, salePrice }],
    },
    userId,
  );
}

describe("getSuggestedRates", () => {
  it("suggests nothing for a product never sold", async () => {
    expect(await SaleRateService.getSuggestedRates({ module: "ARB" })).toEqual({});
  });

  it("prefers the customer's own last rate, else anyone's last", async () => {
    const regular = (await makeCustomer()).id;
    const other = (await makeCustomer()).id;
    const newcomer = (await makeCustomer()).id;

    await sell(regular, 900);
    await sell(other, 1000);

    expect(
      await SaleRateService.getSuggestedRates({ module: "ARB", customerId: regular }),
    ).toEqual({ [productId]: 900 });
    expect(
      await SaleRateService.getSuggestedRates({ module: "ARB", customerId: newcomer }),
    ).toEqual({ [productId]: 1000 });
  });

  it("ignores deleted sales", async () => {
    const customerId = (await makeCustomer()).id;
    await sell(customerId, 900);
    const later = await sell(customerId, 950);
    await ArbSaleService.deleteArbSale(later.id, userId);

    expect(
      await SaleRateService.getSuggestedRates({ module: "ARB", customerId }),
    ).toEqual({ [productId]: 900 });
  });
});
