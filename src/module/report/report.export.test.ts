import { describe, expect, it } from "vitest";
import {
  buildExportResponse,
  customerWiseExportColumns,
  fieldStaffExportColumns,
  saleExportColumns,
  type SaleExportRow,
} from "./report.export";
import { toSaleLines, toSaleLinesWithEmpties } from "./report.lines";
import { toCustomerWiseLines } from "./report.rollup";

function buildRow(overrides: Partial<SaleExportRow> = {}): SaleExportRow {
  return {
    trNo: "COM-20260814-00001",
    createdAt: new Date("2026-08-14"),
    totalAmount: 1000,
    paidAmount: 400,
    discount: 50,
    paymentType: "CASH",
    customer: { name: "Hotel Blue" },
    createdBy: { name: "Owner User" },
    items: [
      {
        quantity: 10,
        salePrice: 100,
        netTotal: 1000,
        saleType: "RENT",
        cylindersDispatched: 10,
        cylindersReturned: 4,
        product: { name: "19 kg Commercial" },
        stock: { batchNo: "BATCH-1" },
      },
    ],
    ...overrides,
  };
}

async function bodyOf(response: Response) {
  return response.text();
}

describe("saleExportColumns", () => {
  const firstLine = () => toSaleLines([buildRow()])[0];

  it("computes balance as total minus paid", () => {
    const balance = saleExportColumns().find((c) => c.header === "Balance")!;

    expect(balance.value(firstLine())).toBe("600.00");
  });

  // Paid 7,000 on 5,800 of gas and 4,000 of deposit: 2,800 is still due, and
  // none of it went toward an earlier one
  it("counts the deposit in the balance, but not in the total", () => {
    const row = buildRow({
      totalAmount: "5800",
      depositAmount: "4000",
      paidAmount: "7000",
      items: [
        { ...buildRow().items[0], quantity: 2, saleType: "SALE", securityDeposit: "2000" },
        { ...buildRow().items[0], quantity: 1, saleType: "RENT" },
      ],
    });
    const columns = saleExportColumns({ withDeposit: true });
    const lines = toSaleLines([row]);
    const cell = (line: number, header: string) =>
      columns.find((c) => c.header === header)!.value(lines[line]);

    expect(cell(0, "Total Amount")).toBe("5800.00");
    expect(cell(0, "Security Deposit")).toBe("4000.00");
    expect(cell(1, "Security Deposit")).toBe("0.00");
    expect(cell(0, "Balance")).toBe("2800.00");
    expect(cell(0, "Paid Toward Earlier Due")).toBe("0.00");
    // ARB takes no deposits
    expect(saleExportColumns().map((c) => c.header)).not.toContain("Security Deposit");
  });

  it("gives item, quantity and type their own columns", () => {
    const columns = saleExportColumns({ withType: true });
    const value = (header: string) =>
      columns.find((c) => c.header === header)!.value(firstLine());

    expect(value("Item")).toBe("19 kg Commercial");
    expect(value("Quantity")).toBe(10);
    expect(value("Type")).toBe("RENT");
  });

  it("calls an outright sale Full, as the screens do", () => {
    const row = buildRow({ items: [{ ...buildRow().items[0], saleType: "SALE" }] });
    const type = saleExportColumns({ withType: true }).find((c) => c.header === "Type")!;
    expect(type.value(toSaleLines([row])[0])).toBe("FULL");

    const headers = fieldStaffExportColumns().map((c) => c.header);
    expect(headers).toEqual(expect.arrayContaining(["Rent", "Full", "Refill"]));
    expect(headers).not.toContain("Sale");
  });

  // ARB lines are neither rented nor sold outright — there is no type to show.
  it("leaves the type column out unless asked", () => {
    expect(saleExportColumns().map((c) => c.header)).not.toContain("Type");
  });

  it("writes an invoice's money on its first line only", () => {
    const row = buildRow({
      items: [buildRow().items[0], { ...buildRow().items[0], product: { name: "47.5 kg" } }],
    });
    const [first, second] = toSaleLines([row]);
    const total = saleExportColumns().find((c) => c.header === "Total Amount")!;

    expect(total.value(first)).toBe("1000.00");
    expect(total.value(second)).toBe("");
  });

  it("adds the empties and custody columns only when asked", () => {
    const plain = saleExportColumns().map((c) => c.header);
    expect(plain).not.toContain("Empties Taken");
    expect(plain).not.toContain("Cylinders With Customer");
  });

  it("writes the empties taken and what the customer then holds", () => {
    const columns = saleExportColumns({
      withType: true,
      withEmpties: true,
      withCustody: true,
    });
    const lines = toSaleLinesWithEmpties([
      buildRow({
        items: [{ ...buildRow().items[0], productId: 3 }],
        returns: [
          { productId: 3, quantity: 5, product: { name: "19 kg Commercial" } },
          { productId: 6, quantity: 2, product: { name: "47.5 kg" } },
        ],
        custodyAfter: { 3: 1, 6: 0 },
      }),
    ]);
    const cells = (header: string) =>
      lines.map((line) => columns.find((c) => c.header === header)!.value(line));

    expect(cells("Item")).toEqual(["19 kg Commercial", "47.5 kg"]);
    expect(cells("Type")).toEqual(["RENT", "COLLECT"]);
    expect(cells("Quantity")).toEqual([10, ""]);
    // 5 collected on the invoice and 4 returned against the line since
    expect(cells("Empties Taken")).toEqual([9, 2]);
    expect(cells("Cylinders With Customer")).toEqual([1, 0]);
  });
});

describe("buildExportResponse", () => {
  it("renders excel as CSV with a header row", async () => {
    const response = buildExportResponse({
      format: "excel",
      title: "SALE REPORT",
      filenameBase: "sale_report",
      meta: ["Date Range: 2026-08-01 to 2026-08-14"],
      columns: [
        { header: "Tr No", value: (r: SaleExportRow) => r.trNo ?? "" },
        { header: "Customer", value: (r) => r.customer?.name ?? "" },
      ],
      rows: [buildRow()],
    });

    const body = await bodyOf(response);

    expect(response.headers.get("Content-Type")).toContain("text/csv");
    expect(response.headers.get("Content-Disposition")).toContain(".csv");
    expect(body.split("\n")[0]).toBe("Tr No,Customer");
    expect(body.split("\n")[1]).toBe("COM-20260814-00001,Hotel Blue");
  });

  // A customer called "Blue, Hotel" must not shift every later column.
  it("quotes cells containing commas, quotes or newlines", async () => {
    const response = buildExportResponse({
      format: "excel",
      title: "SALE REPORT",
      filenameBase: "sale_report",
      meta: [],
      columns: [{ header: "Customer", value: (r: SaleExportRow) => r.customer?.name ?? "" }],
      rows: [
        buildRow({ customer: { name: 'Blue, "Grand" Hotel' } }),
      ],
    });

    const body = await bodyOf(response);

    expect(body.split("\n")[1]).toBe('"Blue, ""Grand"" Hotel"');
  });

  it("renders pdf as tab separated text carrying the meta lines", async () => {
    const response = buildExportResponse({
      format: "pdf",
      title: "SALE REPORT",
      filenameBase: "sale_report",
      meta: ["Total Invoices: 1"],
      columns: [{ header: "Tr No", value: (r: SaleExportRow) => r.trNo ?? "" }],
      rows: [buildRow()],
    });

    const body = await bodyOf(response);

    expect(response.headers.get("Content-Disposition")).toContain(".txt");
    expect(body).toContain("SALE REPORT");
    expect(body).toContain("Total Invoices: 1");
  });
});

describe("customerWiseExportColumns", () => {
  const customer = {
    customerId: 1,
    customerName: "Beach Hotel",
    openingEmpty: 3,
    rentedQty: 5,
    soldQty: 0,
    emptyBack: 2,
    balanceEmpty: 6,
    openingBalance: 100,
    salesAmount: 50,
    deposits: 0,
    receipts: 20,
    receiptTypes: ["CASH" as const],
    outstanding: 130,
    products: [
      { productId: 10, productName: "19 kg", openingEmpty: 3, rentedQty: 4, soldQty: 0, emptyBack: 2, balanceEmpty: 5 },
      { productId: 20, productName: "47.5 kg", openingEmpty: 0, rentedQty: 1, soldQty: 0, emptyBack: 0, balanceEmpty: 1 },
    ],
  };

  it("writes money on the customer line only, so the columns still sum", () => {
    const columns = customerWiseExportColumns();
    const lines = toCustomerWiseLines([customer]);
    const cell = (line: number, header: string) =>
      columns.find((c) => c.header === header)!.value(lines[line]);

    expect(lines).toHaveLength(3);
    expect(cell(0, "Outstanding Balance")).toBe("130.00");
    expect(cell(0, "Receipt Type")).toBe("Cash");
    expect(cell(1, "Outstanding Balance")).toBe("");
    expect(cell(1, "Customer")).toBe("   19 kg");
    expect(cell(1, "Balance Empty Cylinders")).toBe(5);
    expect(cell(0, "Balance Empty Cylinders")).toBe(6);
  });

  it("names the size on the customer line when there is only one", () => {
    const single = { ...customer, products: [customer.products[0]] };
    const lines = toCustomerWiseLines([single]);

    expect(lines).toHaveLength(1);
    expect(customerWiseExportColumns()[0].value(lines[0])).toBe(
      "Beach Hotel (19 kg)",
    );
  });
});
