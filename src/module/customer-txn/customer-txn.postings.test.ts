import { describe, expect, it } from "vitest";
import { pairInvoicePostings, type PostingRow } from "./customer-txn.postings";

let nextId = 0;
const row = (entryType: PostingRow["entryType"], amount: number, extra: Partial<PostingRow> = {}): PostingRow => ({
  id: ++nextId,
  customerId: 1,
  entryType,
  amount,
  refType: "INVOICE",
  refId: 6,
  voidedEntryId: null,
  notes: null,
  ...extra,
});
const charge = (amount: number, extra?: Partial<PostingRow>) => row("SALE_CHARGE", amount, extra);
const payment = (amount: number, extra?: Partial<PostingRow>) => row("PAYMENT", -amount, extra);
const takeBack = (owing: number, extra?: Partial<PostingRow>) =>
  row("ADJUSTMENT", -owing, { notes: "Reversal — COM #6", ...extra });

describe("pairInvoicePostings", () => {
  it("leaves one version standing for each live invoice", () => {
    const first = payment(1000);
    const undo = takeBack(500);
    const second = payment(700);
    const { standing, takenBackBy } = pairInvoicePostings([
      charge(1500), first, undo, charge(1500), second,
    ]);

    expect(standing).toMatchObject([{ total: 1500, paid: 700, paymentId: second.id }]);
    expect(takenBackBy.get(undo.id)).toMatchObject({ total: 1500, paid: 1000, paymentId: first.id });
  });

  it("leaves nothing standing for a deleted one", () => {
    expect(pairInvoicePostings([charge(1500), payment(1000), takeBack(500)]).standing).toEqual([]);
  });

  // Older charges do not say what they are for; the reversals always did
  it("pairs history, where only the reversal names the invoice", () => {
    const undo = takeBack(500);
    const { takenBackBy } = pairInvoicePostings([charge(1500), payment(1000), undo, charge(1500)]);
    expect(takenBackBy.get(undo.id)).toMatchObject({ total: 1500, paid: 1000 });
  });

  it("tells two invoices with one number apart by kind, even owing the same", () => {
    const undo = takeBack(0);
    const { standing, takenBackBy } = pairInvoicePostings([
      charge(1500, { notes: "COM #6" }), payment(1500),
      charge(800, { notes: "ARB #6" }), payment(800),
      undo,
    ]);
    expect(takenBackBy.get(undo.id)).toMatchObject({ total: 1500, source: "COM" });
    expect(standing).toMatchObject([{ total: 800, source: "ARB" }]);
  });

  it("does not take back an invoice known to be of the other kind", () => {
    const undo = takeBack(500);
    const { standing, takenBackBy } = pairInvoicePostings([charge(500, { notes: "ARB #6" }), undo]);
    expect(takenBackBy.size).toBe(0);
    expect(standing).toHaveLength(1);
  });

  it("follows a payment reversed on its own, before and after an edit", () => {
    const paid = payment(1000);
    const undo = takeBack(1500);
    const { standing, takenBackBy } = pairInvoicePostings([
      charge(1500),
      paid,
      row("ADJUSTMENT", 1000, { voidedEntryId: paid.id }),
      undo,
      charge(1500),
    ]);
    // Taken back unpaid: the reversal had already given the money back
    expect(takenBackBy.get(undo.id)).toMatchObject({ total: 1500, paid: 0 });
    expect(standing).toMatchObject([{ total: 1500, paid: 0 }]);
  });

  it("ignores payments on the account, refunds and other customers", () => {
    const undo = takeBack(500, { customerId: 2 });
    const { standing, takenBackBy } = pairInvoicePostings([
      charge(500),
      payment(200, { refType: "MANUAL" }),
      row("DEPOSIT", 2000),
      undo,
    ]);
    expect(standing).toMatchObject([{ total: 500, paid: 0 }]);
    expect(takenBackBy.size).toBe(0);
  });
});
