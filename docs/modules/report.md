# report

**Purpose.** Read-only reports over the same models, with Excel/PDF export.

**Files.** `src/module/report/{report.service,report.payload.schema,report.serializer,report.export,report.lines,report.custody,report.rollup,report.profit}.ts`
· UI `src/app/(dashboard)/reports/` (shared `_components/`: filter card, summary
tiles, results table, filter state, `SaleReportView`) · tests
`report.service.integration.test.ts`, `report.export.test.ts`, `report.lines.test.ts`,
`report.custody.test.ts`, `report.rollup.test.ts`, `report.profit.test.ts`

**Reports.** Sale (`DOM` / `ARB` / `COM`), **product wise**, **customer wise**,
**profit**, expense, purchase. Each has `/export`. (Product wise replaced sale-by-product on
2026-11-18.) They return `{ summary, data, pagination }` — **not** the
`ApiResponse` envelope; the pages consume that shape directly.

**Scope.** `ReportActor = Actor`; `authorFilter(actor, staffId?)` uses
`SCOPES.REPORT`: own-scope → pinned to `createdById = userId` (a `staffId` sent by
hand is ignored); `"none"` throws; all-scope may narrow by `staffId`. Applies to
the sale, expense and purchase reports (purchase had no actor before 2026-08-16
and leaked agency-wide figures). **Product wise and customer wise are not
scoped**: they are agency-wide by nature (stock, customer balances), so each has
a permission of its own — `report.product_wise`, `report.customer_wise` — held by
no starter role. Only the owner sees them until a role is granted one.

**Dates.** `assertAndNormalizeRange` → `startOfBusinessDay(from)` /
`endOfBusinessDay(to)` (India time); `from > to` is refused. Sales are filtered on
`createdAt`, purchases on `purchaseDate`, expenses on `date`.

**Sale reports — one row per item** (since 2026-09-30). `report.lines.ts`
expands invoices to lines — `toSaleLinesWithEmpties` for the three sale reports
on screen and the dom / commercial exports, plain `toSaleLines` where there are
no empties (ARB and purchase exports) — so the table and the file match row for
row. Columns: Tr No (date under it), Customer (domestic: **Field staff**), Staff
(domestic: "Entered by"), Item (batch under it), **Type** (dom and commercial
only — ARB has none), **Qty**, **Empties taken** (dom and commercial), **With
Customer** (commercial only), Discount, Paid, Total. The export keeps Date and
Batch as columns of their own. **Money columns only on an invoice's first
line**, so column totals are right. The results header says "N invoices"
(`countNoun`) since rows outnumber invoices. Pagination is per invoice.

**Empties taken** (2026-12-30, a client request) comes from `emptiesOf` in
`src/lib/sale-empties.ts`, shared with the sale lists and their detail dialogs:
a REFILL line takes one per cylinder; a domestic RENT line its
`emptiesCollected`; a commercial product's `CommercialSaleReturn` goes on its
first RENT or SALE line, plus any return recorded against the line later. A
product collected without being sold on the invoice gets a row of its own, type
**COLLECT**.

**Deposit** (2026-12-31, dom and commercial) is each line's security deposit, on
its own line rather than the invoice's first, with a "Security Deposits" tile.
Total stays the gas alone, so it still matches Net Total and Paid can be more
than it. The export's Balance and Paid Toward Earlier Due are worked out against
total + deposit.

**With Customer** is what the customer holds of that cylinder **after the
invoice** (`custodyAfter`, `report.custody.ts`), once per product per invoice.
Until 2026-12-30 it was the line's own dispatched − returned, which ignored
empties collected on invoices: on production it added up to 140 while customers
held 60. It is worked back from `CustomerCylinderLedger` through every live
invoice of those customers since the oldest one listed, whatever the filters.
A return recorded later against a line counts on that line's invoice.

**Export (`report.export.ts`).** `excel` is CSV Excel opens natively; `pdf` is a
tab-separated text listing (no PDF renderer bundled). `saleExportColumns({ withType,
withEmpties, withCustody, withFieldStaff, withDeposit })`: dom `{ withType,
withEmpties, withFieldStaff, withDeposit }`, commercial `{ withType, withEmpties,
withCustody, withDeposit }`, ARB `{}`.
Its "Balance" is per invoice through
`invoiceBalance` — never negative; a payment beyond the invoice (an earlier
due settled, since 2026-11-27) shows in "Paid Toward Earlier Due" instead.

**Domestic scopes on the field staff.** `ownerColumn("DOM") = "fieldStaffId"`:
own scope and the staff filter key on whose round it was rather than who
entered it. The customer filter does not apply to domestic (the UI hides it).

**Field staff** (`getFieldStaffReport`, rollup in `report.field-staff.ts`,
since 2026-12-08). One row per field staff per India day, with a line per
product: Rent / Full / Refill counts (commercial and domestic kept apart),
Empties In (collected on a commercial invoice, the empty a refill swap brings
back, a domestic rent line's empties), then the day's Invoices, Cash, Cheque
and Total Collected. Commercial is dated by `invoiceDate` and keyed on
`fieldStaffId`; domestic by `createdAt` on `fieldStaffId`; ARB invoices and
payments taken on a customer's account (`PAYMENT`, `refType MANUAL`, not
reversed) on their author. Security deposits (2026-12-31): **Deposits** is what
the day's sales took, **Refunds** what was handed back in cash or by cheque, and
Cash / Cheque / Total are after refunds, so a day of refunds alone is negative. A
domestic refund is the chosen field staff's, a commercial one whoever recorded
it (`standingRefundsWhere`), and the returned cylinder counts in Empties In. A
payment with no method counts as cash. Scope pair
`SCOPES.FIELD_STAFF_REPORT` — own scope pins the staff to the actor whatever
`staffId` is sent. Every row is returned (no paging). Export through
`toFieldStaffLines` / `fieldStaffExportColumns`: one line per product, the
day's money on its first line only. Routes `GET /api/reports/field-staff`,
`/export` (`report.export`; the service enforces the scope), `/staff` (the
filter, `report.field_staff.all`).

**Product wise** (`getProductWiseReport`). Per product: Opening Stock, Purchase
Qty, Sales Qty, Adjustments, Closing Stock, Total Amount — and **Opening +
Purchase − Sales + Adjustments = Closing** on every row (asserted in tests).
- Cylinders read the cylinder ledger: opening = Σ `filledDelta` before the
  range; purchase = `PURCHASE_FULL/FILL`, sales = −(`SALE_OUT` + `RENT_DELIVERY` + `REFILL`),
  adjustments = `ADJUSTMENT`, all inside it. Reversal rows keep their type with
  the sign flipped, so a sale voided in the range nets out. Closing is what the
  godown held — equal to `GodownInventory.filledQty` when the range ends today.
- ARB / other have no ledger: closing is today's `Stock.quantity` walked back
  through purchases (dated by `Purchase.createdAt`), sale lines and manual
  batches recorded after the range; opening then walks back through the range.
  A manual batch (`purchaseId` null) counts as an adjustment at the quantity it
  started with (left + sold from it). Edits to a manual batch's quantity have no
  dated record, so they land in its creation.
- Sales Qty for cylinders is ledger-net; Total Sale Amount is the current sale
  lines (`netTotal`) of undeleted sales — after the line's unit discount for
  commercial lines from 2026-11-28, before any discount on older lines. They agree unless a sale is edited or deleted *after* the
  range it was made in.

**Customer wise** (`getCustomerWiseReport`, pure fold in `report.rollup.ts`).
One row per customer, with a **sub row per cylinder size** when there is more
than one (`ReportResults` `subRows`; the export writes the same lines, money on
the customer line only).
- Money from the ledger: opening = everything before the range plus `OPENING`
  rows whenever dated; sales = `SALE_CHARGE` less the totals taken back;
  deposits = `DEPOSIT` + `DEPOSIT_REFUND`; receipts = `PAYMENT` − payment
  reversals (`voidedEntryId`) − the payments taken back − `REFUND_PAID`. An
  edited or deleted invoice is taken back by one `ADJUSTMENT` for `total − paid`,
  which `pairInvoicePostings` splits into the two (since 2026-12-31 — before, an
  edit added the payment to both Sales and Receipts again). Each part is dated by
  when it was written, so an edit never changes a month already past. Opening +
  Sales + Deposits − Receipts =
  Outstanding = `CustomerBalance` when the range ends today. A cash refund takes
  the same off deposits and receipts, so outstanding stays. `customerMoneyEvents`
  names every entry type with no default: a new one has to be placed, or it does
  not compile.
- Receipt type from `CustomerPaymentLedger.paymentMethod`, only those with
  something left after reversals and corrections; "Not recorded" for
  standalone payments made before 2026-11-18 (the method was validated and
  dropped — see customer-txn).
- Cylinders have no ledger of their own, so `customerCylinderEvents` rebuilds
  them from dated records: onboarding balance (opening), commercial RENT lines
  (rented), SALE lines (sold outright — counted, never held),
  `CommercialSaleReturn` (taken back), per-line `PATCH …/return` returns (dated
  by their `Cylinder return — COM #<sale> item #<line>` ledger rows, remainder by
  the line's `updatedAt`), and customer-linked domestic sales from before
  2026-11-02. Opening + Rented − Taken back = Balance =
  `CustomerCylinderLedger.pendingCylinder` when the range ends today (tested).
- Customers registered after the range, or with nothing to show, are left out.

**Profit** (`getProfitReport`, pure fold in `report.profit.ts`, added
2026-11-25). `view = category | item`, optional `category` (`COMMERCIAL` /
`DOMESTIC` / `ARB`); a category is a sale module, not a product type.
- Sales per line = the invoice's `totalAmount` (net of discount) shared over
  its lines by line value (`allocateInvoice`; quantity if every line is ₹0;
  the last line takes the rounding), so item rows sum to the invoice and the
  items of a category sum to its row. Cost = `Stock.productCost` × quantity of
  the batch the line drew from — the dashboard's rule, so the summary's gross
  profit equals dashboard revenue − cost for the same range (checked against
  the dev data). Dated on `createdAt`, like the sale reports.
- Category view always lists all three (zeros included) unless filtered. A
  line from a batch with no cost counts as ₹0 and is flagged (`uncostedQty`,
  a warning on the page, "Qty Without Cost" in the export) rather than hidden.
- Summary adds the period's expenses (agency-wide, by `date`) and net profit,
  only when no category is picked — expenses belong to no category.
- `depositsCollected` / `depositsRefunded` (2026-12-31) are two cards beside the
  profit, for the same period and category: security deposits taken on sales, and
  refunds that stand, however paid. They are not given to the fold, so the profit
  figures are identical with and without a deposit (tested).
- Agency-wide, permission `report.profit` (migration
  `20261125090000_profit_report_permission`), held by no role: owner only
  until granted. Collection-only commercial invoices have no lines and count
  for nothing.

**Routes.** `GET /api/reports/{dom-sale,arb-sale,commercial-sale,expense,purchase}`
(`report.read`), `/product-wise` (`report.read` + `report.product_wise`),
`/customer-wise` (`report.read` + `report.customer_wise`), `/profit`
(`report.read` + `report.profit`); each `…/export` adds
`report.export`.

**Open client requests** (`TODO.md`): lock the date range for sales users; hide
discount from sales users.
