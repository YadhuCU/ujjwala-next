import { beforeEach, describe, expect, it } from "vitest";
import {
  CommercialSaleType,
  PaymentType,
  ProductType,
} from "@/generated/client";
import { businessDayKey } from "@/lib/business-day";
import { PERMISSIONS } from "@/lib/permissions";
import {
  balanceOf,
  makeCustomer,
  makeFieldStaff,
  makeProduct,
  makeStock,
  makeUser,
  seedGodown,
} from "@/test/factories";
import * as CommercialSaleService from "@/module/commercial-sale/commercial-sale.service";
import * as DashboardService from "@/module/dashboard/dashboard.service";
import * as DomSaleService from "@/module/dom-sale/dom-sale.service";
import * as SecurityDepositService from "@/module/security-deposit/security-deposit.service";
import { buildExportResponse, saleExportColumns } from "./report.export";
import { toSaleLinesWithEmpties } from "./report.lines";
import { serializeSaleReportRow } from "./report.serializer";
import * as ReportService from "./report.service";

// =============================================================================
// A security deposit is money collected, but it is not a sale. Every report
// that reads sales has to come out the same with and without one; every report
// that reads money has to show it.
// =============================================================================

const DAY = 24 * 60 * 60 * 1000;
const today = new Date();
// Rows are stamped "now", so ranges are relative to today, never pinned
const range = { from: new Date(today.getTime() - 7 * DAY), to: today, page: 1, limit: 20 };

let ownerId: number;
let raviId: number;
let customerId: number;
let kg19: number;
let kg14: number;
let stock19: number;
let stock14: number;

const owner = () => ({ userId: ownerId, permissions: [], isOwner: true });

beforeEach(async () => {
  ownerId = (await makeUser("Owner")).id;
  raviId = (await makeFieldStaff("Ravi")).id;
  customerId = (await makeCustomer({ name: "Hotel Aryaas" })).id;
  kg19 = (await makeProduct(ProductType.COMMERCIAL, { name: "19 kg" })).id;
  kg14 = (await makeProduct(ProductType.DOMESTIC, { name: "14.2 kg" })).id;
  await seedGodown(kg19, { filledQty: 50 });
  await seedGodown(kg14, { filledQty: 50 });
  // Batches cost ₹800 each (makeStock)
  stock19 = (await makeStock(kg19, 50)).id;
  stock14 = (await makeStock(kg14, 50)).id;
});

const sellCommercial = (deposit: number, paidAmount: number, quantity = 2) =>
  CommercialSaleService.createCommercialSale(
    {
      customerId,
      invoiceDate: new Date(`${businessDayKey(today)}T00:00:00.000Z`),
      paymentType: PaymentType.CASH,
      paidAmount,
      fieldStaffId: raviId,
      notes: undefined,
      items: [
        {
          stockId: stock19,
          saleType: CommercialSaleType.SALE,
          quantity,
          salePrice: 2900,
          unitDiscount: undefined,
          securityDeposit: deposit,
        },
      ],
      returns: [],
    },
    owner(),
  );

const sellDomestic = (deposit: number, quantity = 1) =>
  DomSaleService.createDomSale(
    {
      fieldStaffId: raviId,
      paymentType: PaymentType.CASH,
      discount: undefined,
      notes: undefined,
      items: [
        {
          stockId: stock14,
          quantity,
          salePrice: 900,
          saleType: CommercialSaleType.SALE,
          emptiesCollected: 0,
          securityDeposit: deposit,
        },
      ],
    },
    owner(),
  );

const refundCommercial = (settlement: "CASH" | "CHEQUE" | "DUES", by = ownerId) =>
  SecurityDepositService.createRefund(
    { source: "COMMERCIAL", customerId, productId: kg19, quantity: 1, unitAmount: 2000, settlement, notes: undefined },
    by,
  );
const refundDomestic = () =>
  SecurityDepositService.createRefund(
    { source: "DOMESTIC", fieldStaffId: raviId, productId: kg14, quantity: 1, unitAmount: 2200, settlement: "CASH", notes: undefined },
    ownerId,
  );

const dashboard = (actor: Parameters<typeof DashboardService.getDashboard>[1] = owner()) =>
  DashboardService.getDashboard(
    { view: "day", from: businessDayKey(range.from), to: businessDayKey(today) },
    actor,
  );

describe("a deposit is not a sale", () => {
  // Everything that reads what was sold, in one place
  async function salesFigures() {
    const [category, item, board, products, rates] = await Promise.all([
      ReportService.getProfitReport({ ...range, view: "category" }),
      ReportService.getProfitReport({ ...range, view: "item" }),
      dashboard(),
      ReportService.getProductWiseReport(range),
      ReportService.getSaleReport("COMMERCIAL", range, owner()),
    ]);
    const { depositsCollected, depositsRefunded, ...profit } = category.summary;
    const { totalCollections, ...kpis } = board.kpis;
    void [depositsCollected, depositsRefunded, totalCollections];
    return {
      profit,
      categoryRows: category.data,
      itemRows: item.data.map((row) => ({ ...row, key: null, productId: null })),
      kpis,
      // Collections are money, and the only figure here that may move
      trend: board.trend.map((bucket) => ({ ...bucket, collections: null })),
      breakdown: board.productBreakdown,
      productWise: products.data.map((row) => [row.salesQty, row.totalAmount]),
      saleTotals: [rates.summary.totalSubtotal, rates.summary.totalNetTotal],
    };
  }

  it("leaves profit, revenue, sales by type and product totals exactly as they were", async () => {
    const commercial = await sellCommercial(0, 5800);
    const domestic = await sellDomestic(0);
    const without = await salesFigures();
    expect(without.profit.sales).toBe(6700);

    // The same two sales, now with a deposit on each
    await CommercialSaleService.deleteCommercialSale(commercial.id, ownerId);
    await DomSaleService.deleteDomSale(domestic.id, owner());
    await sellCommercial(2000, 7000);
    await sellDomestic(2200);

    expect(await salesFigures()).toEqual(without);
  });

  it("keeps the worked example's profit at sales less cost, refunded or not", async () => {
    await sellCommercial(2000, 7000);
    const profit = async () =>
      (await ReportService.getProfitReport({ ...range, view: "category" })).summary;

    // 5,800 of gas from a batch that cost 800 each
    expect(await profit()).toMatchObject({ sales: 5800, cost: 1600, grossProfit: 4200 });
    await refundCommercial("DUES");
    expect(await profit()).toMatchObject({ sales: 5800, cost: 1600, grossProfit: 4200 });
  });
});

describe("profit report deposit cards", () => {
  it("total what was taken and given back, by category", async () => {
    await sellCommercial(2000, 7000);
    await sellDomestic(2200, 2);
    await refundCommercial("DUES");
    await refundDomestic();
    const reversed = await refundCommercial("CASH");
    await SecurityDepositService.reverseRefund(reversed.id, ownerId);

    const cards = async (category?: "COMMERCIAL" | "DOMESTIC" | "ARB") => {
      const { summary } = await ReportService.getProfitReport({ ...range, view: "category", category });
      return [summary.depositsCollected, summary.depositsRefunded];
    };
    expect(await cards()).toEqual([8400, 4200]);
    expect(await cards("COMMERCIAL")).toEqual([4000, 2000]);
    expect(await cards("DOMESTIC")).toEqual([4400, 2200]);
    expect(await cards("ARB")).toEqual([0, 0]);
  });

  it("count only the period, and not a deleted sale", async () => {
    const sale = await sellCommercial(2000, 0);
    const longAgo = { from: new Date("2020-01-01"), to: new Date("2020-01-31") };
    const old = await ReportService.getProfitReport({ ...range, ...longAgo, view: "category" });
    expect(old.summary).toMatchObject({ depositsCollected: 0, depositsRefunded: 0 });

    await CommercialSaleService.deleteCommercialSale(sale.id, ownerId);
    const now = await ReportService.getProfitReport({ ...range, view: "category" });
    expect(now.summary.depositsCollected).toBe(0);
  });
});

describe("sale reports", () => {
  it("total the deposits beside the sales, never in them", async () => {
    await sellCommercial(2000, 7000);
    const { summary, data } = await ReportService.getSaleReport("COMMERCIAL", range, owner());
    expect(summary).toMatchObject({ totalNetTotal: 5800, totalDeposit: 4000 });

    const row = serializeSaleReportRow(data[0]);
    expect(row).toMatchObject({ totalAmount: 5800, depositAmount: 4000, paidAmount: 7000 });
    expect(row.items[0].securityDeposit).toBe(2000);
  });

  // Without the deposit in the balance, 7,000 paid on 5,800 of gas would read
  // as 1,200 toward an earlier due
  it.each([
    ["COMMERCIAL", "2800.00"],
    ["DOM", "0.00"],
  ] as const)("export the deposit, and a balance that includes it (%s)", async (kind, balance) => {
    if (kind === "COMMERCIAL") await sellCommercial(2000, 7000);
    else await sellDomestic(2200);

    const rows = await ReportService.getSaleReportRows(kind, range, owner());
    const csv = await buildExportResponse({
      format: "excel",
      title: "T",
      filenameBase: "t",
      meta: [],
      columns: saleExportColumns({ withType: true, withEmpties: true, withDeposit: true }),
      rows: toSaleLinesWithEmpties(rows) as never,
    }).text();
    const [header, line] = csv.split("\n").map((l) => l.split(","));
    const cell = (name: string) => line[header.indexOf(name)];

    expect(cell("Security Deposit")).toBe(kind === "DOM" ? "2200.00" : "4000.00");
    expect(cell("Total Amount")).toBe(kind === "DOM" ? "900.00" : "5800.00");
    expect(cell("Balance")).toBe(balance);
    expect(cell("Paid Toward Earlier Due")).toBe("0.00");
  });

  it("still work for ARB, which has no deposits", async () => {
    const { summary } = await ReportService.getSaleReport("ARB", range, owner());
    expect(summary.totalDeposit).toBe(0);
  });
});

describe("customer wise report", () => {
  const rowNow = async () => {
    const { data, summary } = await ReportService.getCustomerWiseReport(range);
    const row = data.find((r) => r.customerId === customerId)!;
    // The rule on every row, and the ledger it has to end at
    expect(row.openingBalance + row.salesAmount + row.deposits - row.receipts).toBe(row.outstanding);
    expect(row.outstanding).toBe(await balanceOf(customerId));
    expect(summary.deposits).toBe(row.deposits);
    return row;
  };

  it("reconciles through a sale, each kind of refund, and a reversal", async () => {
    await sellCommercial(2000, 7000, 3);
    expect(await rowNow()).toMatchObject({
      salesAmount: 8700, deposits: 6000, receipts: 7000, outstanding: 7700, receiptTypes: ["CASH"],
    });

    // Off what they owe: only the deposits move
    await refundCommercial("DUES");
    expect(await rowNow()).toMatchObject({ salesAmount: 8700, deposits: 4000, receipts: 7000, outstanding: 5700 });

    // Handed over: deposits and receipts both come down, outstanding does not
    const cheque = await refundCommercial("CHEQUE");
    expect(await rowNow()).toMatchObject({
      salesAmount: 8700, deposits: 2000, receipts: 5000, outstanding: 5700,
      // The cheque went out; nothing was received by cheque
      receiptTypes: ["CASH"],
    });

    await SecurityDepositService.reverseRefund(cheque.id, ownerId);
    expect(await rowNow()).toMatchObject({
      salesAmount: 8700, deposits: 4000, receipts: 7000, outstanding: 5700, receiptTypes: ["CASH"],
    });
  });

  it("reconciles after an edit and a delete", async () => {
    const sale = await sellCommercial(2000, 0);
    await CommercialSaleService.updateCommercialSale(
      sale.id,
      {
        customerId,
        invoiceDate: sale.invoiceDate,
        paymentType: PaymentType.CASH,
        paidAmount: 0,
        fieldStaffId: undefined,
        notes: undefined,
        items: [{ stockId: stock19, saleType: CommercialSaleType.SALE, quantity: 1, salePrice: 2900, unitDiscount: undefined, securityDeposit: 1500 }],
        returns: [],
      },
      owner(),
    );
    expect(await rowNow()).toMatchObject({ salesAmount: 2900, deposits: 1500, outstanding: 4400 });

    await CommercialSaleService.deleteCommercialSale(sale.id, ownerId);
    const { data } = await ReportService.getCustomerWiseReport(range);
    // Nothing left to say about them
    expect(data.find((r) => r.customerId === customerId)?.deposits ?? 0).toBe(0);
  });
});

describe("field staff report", () => {
  const report = (staffId?: number) =>
    ReportService.getFieldStaffReport({ ...range, staffId }, owner());

  it("shows a day's deposits and refunds, with the cash left after them", async () => {
    await sellCommercial(2000, 9800);
    await sellDomestic(2200, 2);
    await refundDomestic();

    const { data } = await report(raviId);
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      staffName: "Ravi",
      deposits: 8400,
      refunds: 2200,
      // 9,800 + (1,800 + 4,400) − 2,200
      cash: 13800,
      cheque: 0,
      total: 13800,
    });
    // The cylinder that came back is an empty he brought in
    expect(data[0].lines.find((l) => l.productId === kg14)).toMatchObject({ sale: 2, emptiesIn: 1 });
  });

  it("puts a commercial refund on whoever recorded it, below zero if that is all they did", async () => {
    await sellCommercial(2000, 9800);
    await refundCommercial("CHEQUE");

    const { data, summary } = await report();
    const day = data.find((d) => d.staffId === ownerId)!;
    expect(day).toMatchObject({ refunds: 2000, cash: 0, cheque: -2000, total: -2000 });
    expect(summary).toMatchObject({ deposits: 4000, refunds: 2000, cash: 9800, cheque: -2000, total: 7800 });
  });

  it("counts no money for a refund off dues, or one since reversed", async () => {
    await sellCommercial(2000, 9800);
    await refundCommercial("DUES");
    const cash = await refundCommercial("CASH");
    await SecurityDepositService.reverseRefund(cash.id, ownerId);

    const { data } = await report(ownerId);
    expect(data).toMatchObject([{ refunds: 0, cash: 0, total: 0 }]);
    // Only the refund that stands brought a cylinder in
    expect(data[0].lines).toMatchObject([{ productId: kg19, emptiesIn: 1 }]);
  });

  it("shows a field staff member the refunds made through them", async () => {
    await sellDomestic(2200, 2);
    await refundDomestic();
    await sellCommercial(2000, 0);
    await refundCommercial("CASH");

    const { data } = await ReportService.getFieldStaffReport(range, {
      userId: raviId,
      permissions: [PERMISSIONS.REPORT_FIELD_STAFF_OWN],
    });
    expect(data).toMatchObject([{ staffId: raviId, refunds: 2200 }]);
  });
});

describe("dashboard collections", () => {
  it("include deposits, less refunds paid out in cash or by cheque", async () => {
    await sellCommercial(2000, 9800);
    await sellDomestic(2200, 2);
    expect((await dashboard()).kpis.totalCollections).toBe(16000);

    // No money moves
    await refundCommercial("DUES");
    expect((await dashboard()).kpis.totalCollections).toBe(16000);

    const paid = await refundCommercial("CASH");
    await refundDomestic();
    const board = await dashboard();
    expect(board.kpis.totalCollections).toBe(11800);
    expect(board.trend.at(-1)!.collections).toBe(11800);
    expect(board.kpis.totalRevenue).toBe(7600);

    await SecurityDepositService.reverseRefund(paid.id, ownerId);
    expect((await dashboard()).kpis.totalCollections).toBe(13800);
  });

  it("take off only a staff member's own refunds in their own view", async () => {
    await sellCommercial(2000, 0);
    await sellDomestic(2200, 2);
    await refundCommercial("CASH");
    await refundDomestic();

    const mine = await dashboard({
      userId: raviId,
      permissions: [PERMISSIONS.DASHBOARD_READ_OWN, PERMISSIONS.DASHBOARD_KPIS],
    });
    // His round took 6,200 and gave 2,200 back; the office's refund is not his
    expect(mine.kpis.totalCollections).toBe(4000);
  });
});
