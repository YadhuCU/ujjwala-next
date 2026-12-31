// The field staff daily report: one row per field staff per day — what went
// out, what came back, and the money collected. Pure: the service fetches the
// records, this rolls them up, so the rules are unit-testable.
//
// Whose day it is:
//   - commercial invoices and domestic rounds: `fieldStaffId`, whoever typed
//     them in (the office may enter them on the staff member's behalf);
//   - ARB invoices and payments taken on a customer's account: their author,
//     since neither names a field staff;
//   - security deposits given back: a domestic one belongs to the field staff
//     who handed it over, a commercial one to whoever recorded it, like the
//     account payments.
//
// "Empties in" is every empty that came back to the godown with them:
// collected on a commercial invoice, the empty side of a refill swap, the
// empties a domestic rent line collected, and a Full cylinder returned for its
// deposit.
//
// Cash, cheque and total are what is left after refunds were paid out of them,
// so a day of nothing but a refund is below zero.

import type { CommercialSaleType, PaymentType } from "@/generated/enums";

export type FieldStaffCategory = "COMMERCIAL" | "DOMESTIC";

export type FieldStaffLine = {
  productId: number;
  productName: string;
  category: FieldStaffCategory;
  rent: number;
  sale: number;
  refill: number;
  emptiesIn: number;
};

export type FieldStaffDay = {
  /** India business day, yyyy-mm-dd */
  day: string;
  staffId: number;
  staffName: string;
  lines: FieldStaffLine[];
  invoices: number;
  /** Security deposits on the day's sales. Part of cash / cheque once paid. */
  deposits: number;
  /** Deposits handed back in cash or by cheque; already off the figures below. */
  refunds: number;
  cash: number;
  cheque: number;
  total: number;
};

// What the service hands over — already scoped and dated
export type FieldStaffInput = {
  sales: {
    category: FieldStaffCategory;
    day: string;
    staffId: number;
    staffName: string;
    /** Security deposits on the sale; `paidAmount` covers them too. */
    depositAmount?: number;
    paidAmount: number;
    paymentType: PaymentType;
    items: {
      productId: number;
      productName: string;
      saleType: CommercialSaleType;
      quantity: number;
      /** Domestic rent lines: empties collected on the doorstep */
      emptiesCollected?: number;
    }[];
    /** Commercial: empties collected on the invoice */
    returns?: { productId: number; productName: string; quantity: number }[];
  }[];
  /** ARB invoices — money only, no cylinders */
  arbSales: {
    day: string;
    staffId: number;
    staffName: string;
    paidAmount: number;
    paymentType: PaymentType;
  }[];
  /** Payments taken on a customer's account, not on an invoice */
  payments: {
    day: string;
    staffId: number;
    staffName: string;
    amount: number;
    paymentMethod: PaymentType | null;
  }[];
  /** Security deposits given back, reversed ones left out */
  refunds?: {
    category: FieldStaffCategory;
    day: string;
    staffId: number;
    staffName: string;
    productId: number;
    productName: string;
    quantity: number;
    amount: number;
    /** Null when it came off what the customer owes: no money moved */
    paidBy: PaymentType | null;
  }[];
};

const round2 = (value: number) => Math.round(value * 100) / 100;

export function buildFieldStaffDays(input: FieldStaffInput): FieldStaffDay[] {
  const days = new Map<string, FieldStaffDay>();
  const lineMaps = new Map<string, Map<string, FieldStaffLine>>();

  const dayOf = (day: string, staffId: number, staffName: string) => {
    const key = `${day}|${staffId}`;
    let entry = days.get(key);
    if (!entry) {
      entry = {
        day,
        staffId,
        staffName,
        lines: [],
        invoices: 0,
        deposits: 0,
        refunds: 0,
        cash: 0,
        cheque: 0,
        total: 0,
      };
      days.set(key, entry);
      lineMaps.set(key, new Map());
    }
    return { entry, lines: lineMaps.get(key)! };
  };

  const lineOf = (
    lines: Map<string, FieldStaffLine>,
    category: FieldStaffCategory,
    productId: number,
    productName: string,
  ) => {
    const key = `${category}|${productId}`;
    let line = lines.get(key);
    if (!line) {
      line = { productId, productName, category, rent: 0, sale: 0, refill: 0, emptiesIn: 0 };
      lines.set(key, line);
    }
    return line;
  };

  const collect = (entry: FieldStaffDay, amount: number, method: PaymentType | null) => {
    if (amount <= 0) return;
    // A payment with no method recorded came in as cash
    if (method === "CHEQUE") entry.cheque += amount;
    else entry.cash += amount;
  };

  for (const sale of input.sales) {
    const { entry, lines } = dayOf(sale.day, sale.staffId, sale.staffName);
    entry.invoices += 1;
    entry.deposits += sale.depositAmount ?? 0;
    collect(entry, sale.paidAmount, sale.paymentType);

    for (const item of sale.items) {
      const line = lineOf(lines, sale.category, item.productId, item.productName);
      if (item.saleType === "RENT") line.rent += item.quantity;
      else if (item.saleType === "SALE") line.sale += item.quantity;
      else {
        line.refill += item.quantity;
        // The swap brings the customer's empty back
        line.emptiesIn += item.quantity;
      }
      line.emptiesIn += item.emptiesCollected ?? 0;
    }

    for (const back of sale.returns ?? []) {
      lineOf(lines, sale.category, back.productId, back.productName).emptiesIn +=
        back.quantity;
    }
  }

  for (const sale of input.arbSales) {
    const { entry } = dayOf(sale.day, sale.staffId, sale.staffName);
    entry.invoices += 1;
    collect(entry, sale.paidAmount, sale.paymentType);
  }

  for (const payment of input.payments) {
    const { entry } = dayOf(payment.day, payment.staffId, payment.staffName);
    collect(entry, payment.amount, payment.paymentMethod);
  }

  for (const refund of input.refunds ?? []) {
    const { entry, lines } = dayOf(refund.day, refund.staffId, refund.staffName);
    lineOf(lines, refund.category, refund.productId, refund.productName).emptiesIn +=
      refund.quantity;

    if (refund.paidBy === null) continue;
    entry.refunds += refund.amount;
    if (refund.paidBy === "CHEQUE") entry.cheque -= refund.amount;
    else entry.cash -= refund.amount;
  }

  return [...days.entries()]
    .map(([key, entry]) => ({
      ...entry,
      lines: [...lineMaps.get(key)!.values()].sort(
        (a, b) =>
          a.category.localeCompare(b.category) ||
          a.productName.localeCompare(b.productName),
      ),
      deposits: round2(entry.deposits),
      refunds: round2(entry.refunds),
      cash: round2(entry.cash),
      cheque: round2(entry.cheque),
      total: round2(entry.cash + entry.cheque),
    }))
    .sort(
      (a, b) => a.day.localeCompare(b.day) || a.staffName.localeCompare(b.staffName),
    );
}

export function summarizeFieldStaffDays(days: FieldStaffDay[]) {
  const lines = days.flatMap((d) => d.lines);
  return {
    staffDays: days.length,
    invoices: days.reduce((sum, d) => sum + d.invoices, 0),
    cylindersOut: lines.reduce((sum, l) => sum + l.rent + l.sale + l.refill, 0),
    emptiesIn: lines.reduce((sum, l) => sum + l.emptiesIn, 0),
    deposits: round2(days.reduce((sum, d) => sum + d.deposits, 0)),
    refunds: round2(days.reduce((sum, d) => sum + d.refunds, 0)),
    cash: round2(days.reduce((sum, d) => sum + d.cash, 0)),
    cheque: round2(days.reduce((sum, d) => sum + d.cheque, 0)),
    total: round2(days.reduce((sum, d) => sum + d.total, 0)),
  };
}

export const FIELD_STAFF_CATEGORY_LABEL: Record<FieldStaffCategory, string> = {
  COMMERCIAL: "Commercial",
  DOMESTIC: "Domestic",
};

export type FieldStaffReportResponse = {
  summary: ReturnType<typeof summarizeFieldStaffDays>;
  data: FieldStaffDay[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
};
