# customer-txn

**Purpose.** Where a customer stands — balance, cylinders held, full money ledger —
and standalone payments.

**Files.** `src/module/customer-txn/*` · UI `src/app/(dashboard)/customer-txn/[id]/`
(reached from the ledger icon on the customer list) · tests `customer-txn.service.integration.test.ts`,
`customer-txn.invoice-payments.integration.test.ts`, `customer-txn.postings.test.ts`

**Service.**
- `getCustomerSummary(customerId)` → `{ pendingAmount, pendingCylinders (only > 0),
  allCylinderLedgers }`. The sale forms use this for the "Pending cylinders"
  banner and the "N held" / "Customer holds N" hints.
- `getCustomerTransactions(customerId, { entryType?, from?, to?, page, limit })`
  — the ledger, newest first. (`from`/`to` are whole India days — `businessDayRange`.)
- `recordPayment` — appends a `PAYMENT` row with **negative** amount
  (`refId = customerId` for a standalone payment) and its `paymentMethod`
  (CASH / CHEQUE), decrements `CustomerBalance`. Until 2026-11-18 the method was
  validated and then dropped, so older standalone payments have none; invoice
  payments (commercial, ARB) carry their sale's `paymentType`, and migration
  `ledger_payment_method` backfilled them where the sale was unambiguous.
  Needs an existing balance row. **Not capped** at what is owed (README #3).
- `reversePayment` — never deletes. `assertPaymentReversible` then an
  `ADJUSTMENT` row of the opposite sign with `voidedEntryId = paymentId`,
  balance incremented back. `voidedEntryId` is `@unique`, so the database
  guarantees a payment is reversed at most once; the guard turns that into a
  clean 409. **A payment made on an invoice also comes off that invoice**
  (2026-12-31): `clearInvoicePaid` sets its `paidAmount` to 0. Before that the
  invoice kept it, so deleting the invoice after a bounced cheque left the
  customer owing the amount for nothing. Refused for a payment its invoice no
  longer stands on (an edit or delete already took it back), and for one that
  fits two invoices, which only an old charge can.

**One payment, several rows** (`customer-txn.postings.ts`). Editing an invoice
takes back `total − paid` in one `ADJUSTMENT` and posts the charge and the
payment again, so a payment is on the ledger once per edit. **Never add up
`PAYMENT` rows with `refType INVOICE`** to find what was received: read
`paidAmount` off the live invoices, or pair the rows with `pairInvoicePostings`,
which gives the versions still standing and what each `ADJUSTMENT` took back.
Commercial, ARB and old domestic invoices share numbers here, so since
2026-12-31 a `SALE_CHARGE` says which it is in its note ("COM #6", as the
reversals always did); an older one is matched on the amount alone.

**Security deposits** (2026-12-31). The page also has a **Deposit Held** card per
cylinder size and a Refund deposit button (`security_deposit.read` / `.refund`;
field staff see neither). A deposit shows on the ledger as "Security deposit", a
refund as "Deposit refund", and money handed over as "Refund paid". A refund is
reversed from its "Deposit refund" row, which reverses the whole refund. All of
it is `security-deposit.md`; this module only shows the rows.

**Routes.**
| Route | Permission |
|---|---|
| `GET /api/customer-txn/[id]/balance` | `customer.read` |
| `GET /api/customer-txn/[id]/transactions` | `customer.read` |
| `POST /api/customer-txn/[id]/payments` | `customer.update` |
| `DELETE /api/customer-txn/[id]/payments/[paymentId]` (reverse) | `customer.update` |

Recording and reversing payments ride on `customer.update`, not a permission of
their own.
