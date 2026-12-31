import { LedgerEntryType, RefType } from "@/generated/enums";

// An invoice's rows on the money ledger, put back together.
//
// The ledger is append-only, so editing an invoice adds rows rather than
// changing them: one ADJUSTMENT takes back what the old version left owing
// (its total less what was paid on it, in a single figure), and the new
// version is charged and paid again. Each PAYMENT row therefore belongs to one
// *version* of its invoice, and only the last version's still stands. Reading
// PAYMENT rows on their own counts the same money once per edit.
//
// This pairs every version's charge and payment with the row that took them
// back. Pure, so the pairing is tested without a database.

// ─── Types ───────────────────────────────────────────────────────────────────

export type PostingRow = {
  id: number;
  customerId: number;
  entryType: LedgerEntryType;
  amount: number;
  refType: RefType;
  refId: number;
  voidedEntryId: number | null;
  notes: string | null;
};

/** Which kind of invoice: commercial, ARB, or a domestic one from before. */
export type InvoiceSource = "COM" | "ARB" | "DomSale";

/** One version of an invoice, as it was charged. */
export type InvoicePosting = {
  customerId: number;
  /** The invoice's number — which commercial, ARB and old domestic share. */
  refId: number;
  /** Unknown on a charge from before 2026-12-31, which did not say. */
  source?: InvoiceSource;
  total: number;
  /** What was paid on it, less that payment if it has been reversed. */
  paid: number;
  paymentId?: number;
};

// ─── Pairing ─────────────────────────────────────────────────────────────────

const paise = (value: number) => Math.round(value * 100);

/** What a SALE_CHARGE says it is for: "COM #6". Reversals say it already. */
export const chargeNote = (source: InvoiceSource, saleId: number) =>
  `${source} #${saleId}`;

/** From "COM #6" on a charge, or "Reversal — COM #6" on what took it back. */
function sourceOf(notes: string | null): InvoiceSource | undefined {
  return /^(?:Reversal — )?(COM|ARB|DomSale) #\d+$/.exec(notes ?? "")?.[1] as
    | InvoiceSource
    | undefined;
}

/**
 * `standing`: the versions nothing has taken back — one per live invoice.
 * `takenBackBy`: reversal row id → the version it took back.
 *
 * Commercial and ARB invoices are numbered separately, so one customer can have
 * two "INVOICE #6". A version is matched on the exact amount it left owing and
 * on which kind of invoice it says it is; one too old to say is matched on the
 * amount alone. A reversal that matches nothing is simply absent from
 * `takenBackBy`; the caller decides what to do.
 *
 * Rows must be in the order they were written.
 */
export function pairInvoicePostings(rows: readonly PostingRow[]): {
  standing: InvoicePosting[];
  takenBackBy: Map<number, InvoicePosting>;
} {
  const open = new Map<string, InvoicePosting[]>();
  const takenBackBy = new Map<number, InvoicePosting>();
  const byPayment = new Map<number, InvoicePosting>();

  for (const row of rows) {
    if (row.refType !== RefType.INVOICE) continue;
    const key = `${row.customerId}:${row.refId}`;
    const versions = open.get(key) ?? [];
    open.set(key, versions);

    if (row.entryType === LedgerEntryType.SALE_CHARGE) {
      versions.push({
        customerId: row.customerId,
        refId: row.refId,
        source: sourceOf(row.notes),
        total: row.amount,
        paid: 0,
      });
    } else if (row.entryType === LedgerEntryType.PAYMENT) {
      // Written straight after its own charge, in the same transaction
      const version = versions.at(-1);
      if (!version || version.paymentId !== undefined) continue;
      version.paid = -row.amount;
      version.paymentId = row.id;
      byPayment.set(row.id, version);
    } else if (row.entryType === LedgerEntryType.ADJUSTMENT) {
      if (row.voidedEntryId !== null) {
        // The payment alone was reversed: the invoice stands, unpaid. One that
        // had already been taken back keeps the figures it was taken back at.
        const version = byPayment.get(row.voidedEntryId);
        if (version && versions.includes(version)) version.paid = 0;
        continue;
      }
      const source = sourceOf(row.notes);
      const fits = (v: InvoicePosting) =>
        paise(v.total - v.paid) === paise(-row.amount);
      const version =
        versions.findLast((v) => v.source === source && fits(v)) ??
        versions.findLast((v) => (!v.source || !source) && fits(v));
      if (!version) continue;
      versions.splice(versions.indexOf(version), 1);
      takenBackBy.set(row.id, version);
    }
  }

  return { standing: [...open.values()].flat(), takenBackBy };
}
