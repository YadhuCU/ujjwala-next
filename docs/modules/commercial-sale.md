# commercial-sale

**Purpose.** Commercial cylinders, per line RENT, SALE or REFILL, with custody
for RENT and — since
2026-08-23 — cylinders **collected on the invoice being written**.

**Files.** `src/module/commercial-sale/*` · UI `src/app/(dashboard)/commercial-sales/`
(incl. `commercial-sale-return-dialog.tsx`) · tests
`commercial-sale.service.integration.test.ts`, `commercial-sale.serializer.test.ts`,
`commercial-sale.form.test.ts`

**Models.**
- `CommercialSale { …header…, invoiceDate (date), returns[] }`
- `CommercialSaleItem { saleType RENT|SALE|REFILL, quantity, cylindersDispatched,
  cylindersReturned, … }` — `cylindersOutstanding` = dispatched − returned in the
  serializer.
- `CommercialSaleReturn { commercialSaleId, productId, quantity }` — collections
  recorded on the invoice, keyed on **product, not line**.

**Why collections are per product.** Custody can come from an opening balance with
no invoice behind it, so a collection cannot always be attributed to a line that
once dispatched it. It reduces the customer's holding and nothing more.

**Create.** `assertCustomerHoldsCylinders` (collections vs the holding **before**
this invoice) → stocks → `assertGodownHasFilled` (the only sale module that also
checks the godown) → header → `trNo` → items + ledger (`RENT_DELIVERY` / `SALE_OUT`)
→ godown → custody for RENT lines → `writeRecordedReturns` (return row +
`CYLINDER_RETURN` + godown empties via upsert + custody down) → money.
- Unlike domestic, **SALE lines do not add to custody** — outright, nothing expected back.
- **REFILL** (2026-11-20): the customer's empty is swapped for a filled one on
  the spot. One `REFILL` ledger row per product (filled `−q`, empty `+q`), the
  godown moves both ways (`applyGodownRefillEmpties`), no custody,
  `cylindersDispatched = 0`. The reversal unwinds it from the row like any other.
- **Unit discount, per line** (2026-11-28): every item line has a "Unit Disc."
  input, ₹ off each cylinder on that line. Picking a customer fills every line
  with `Customer.discount`, and a new line starts with it; each can then be
  changed, so one product can carry a different rate. The payload carries the
  rate per line only; `lineAmounts` gives each line `netTotal = qty × (price −
  unitDiscount)` and `computeTotals` the invoice `discount` (their sum) and
  total. `assertUnitDiscountsFit` refuses a rate above the line's price. A
  collection-only invoice has no discount. The detail view lists each line's
  rate.
  History: one rate for the whole invoice on 2026-11-27 only
  (`CommercialSale.unitDiscount`, now unused — migration
  `20261128090000_commercial_line_discount` copied it onto those invoices'
  lines, and an edit clears it). Before that, a flat `discount` with no rate,
  kept as saved; the edit form spreads it over the cylinders (to the paisa) so
  saving keeps the total. `netTotal` on lines written before 2026-11-28 is
  before discount.
- **Paid amount is uncapped** (2026-11-27): part payment, or more than the
  invoice — the excess settles the customer's earlier due, or stays as an
  advance. The form shows due before / this invoice / paid now / balance
  after (on edit, "due before" takes this invoice's own `total − paid` back
  out). Per-invoice balance displays go through `invoiceBalance` (never
  negative, plus "paid toward earlier due").
- An invoice may have **zero items** if it has returns (a collection-only visit;
  appears at ₹0 in reports). Both empty is refused. A product may appear once in
  `returns`.

**Security deposit** (2026-12-31). A `SALE` (Full) line carries
`securityDeposit`, rupees per cylinder, on top of the gas. `depositAmount` on the
invoice is their sum; `totalAmount` stays gas only. The customer owes both: the
ledger gets `SALE_CHARGE +gas` and a separate `DEPOSIT +deposit`, and the balance
moves by `gas + deposit − paid`. An edit or delete takes the deposit off with a
`DEPOSIT −deposit` row, and is refused once that deposit has been refunded
(`assertDepositsCoverRefunds`). Refunds are `security-deposit.md`.

**Per-line return (correction path).** `PATCH /api/commercial-sales/[id]/return`
(`commercial_sale.update`), `returnCylinders`: RENT lines only, ≤ outstanding,
increments `cylindersReturned`, writes `CYLINDER_RETURN`, godown, custody.

**Update.** Refused if any **per-line** return exists (`assertNoReturnsRecorded`).
Otherwise reverse (ledger + godown via the invoice's own rows — keyed on
`RefType.COMMERCIAL_SALE`, since a domestic sale can carry the same number — stock, custody of
outstanding rentals, `reverseRecordedReturns` restores collected custody and
deletes the return rows, money) then repost; the holding check for new
collections runs after the reversal. `assertCustodyNotNegative` then checks the
final position: if this invoice's rentals were since collected on a later
invoice and the edit rents out fewer (or moves them to another customer), it is
refused rather than leaving a negative holding; an edit that keeps the rentals
as they were still goes through.

**Delete.** Refused while any RENT line has cylinders outstanding
(`assertNoOutstandingCylinders`); then the same reversal and a soft delete.

**Field staff** (2026-12-08). `CommercialSale.fieldStaffId` is whose round it
was; `createdById` stays who typed it in. `resolveFieldStaff`: a recorder with
`commercial_sale.record_for_others` (the office) may name any active user who
can make commercial sales (`fieldStaffWhere`: a system role or
`commercial_sale.create`), and must pass `assertIsFieldStaff`; anyone else is
always recorded as themselves, and naming someone else is a `ForbiddenError`.
With no name given, create records the recorder and update keeps the invoice's
existing field staff. **The picker is optional** since 2026-12-30: it matters only
when the office types an invoice for a delivery man, which the client has not
confirmed happens, so the form no longer insists. Migration `20261208090000_commercial_field_staff`
backfilled `field_staff_id = created_by_id`. `GET
/api/commercial-sales/field-staff` (create + record_for_others) feeds the
picker. The field staff report keys commercial on this column; the commercial
sale report and the dashboard still key on `createdById`.

**Types offered** (2026-12-31, the client's list): **RENT, FULL** (`SALE` in the
database) **and COLLECT**. REFILL is no longer offered on a new line; an old
REFILL line keeps it in the edit form (`saleTypeOptions`), and the server still
posts it as before. A swap is now RENT with the same number in "Empties in" —
which, unlike REFILL, cannot exceed what the customer is recorded as holding,
so opening holdings have to be right when a customer is created.

**Form** (2026-12-08). One row grid, each row a type: **RENT / SALE / REFILL**
(Stock | Type | Qty | Rate | Unit Disc. | Empties in | Total) or **COLLECT**
(product + count, no stock, no charge — empties picked up with nothing sold).
"Empties in" appears on RENT rows only (SALE rows had it until 2026-12-31), with
an "N held" hint from `getCustomerSummary`; a SALE row has **Security deposit
(₹ each)** in its place, required but 0 is allowed, and its rate is labelled "gas
only"; REFILL shows "Swapped", since the swap already took the
empty. COLLECT is form-only: `toCommercialSalePayload`
(`commercial-sale.form.schema.ts`) turns rows into sale lines plus `returns`
summed per product, so the API is unchanged; `rowsFromSale` goes the other way
for editing (a product's returns go on its first RENT row, else a COLLECT
row, so nothing recorded is dropped). The old "Cylinders collected" section is
gone. The rate auto-fills from `defaultRate` (`use-api.ts`): the product's sale
price, else this customer's last rate for the product, else anyone's last rate
(`GET /api/sale-rates`, `src/module/sale-rate/`). The office sees an
optional Field staff picker; field staff see their own name.

**List** (2026-12-30). **Item, Type, Qty and Empties in** are columns of their
own (`saleLineColumns` in `src/components/sale-line-columns.tsx`, shared with
domestic); an invoice's lines are stacked level across them, a product that was
only collected as a **COLLECT** line. The date sits under the number and the
field staff under the customer, so the table has as many columns as before.
The total is what had to be paid, with "incl. ₹4,000 deposit" under it when there
is one. "Cylinders out" is gone: it ignored empties collected on invoices. On a phone
the item cell carries the whole line.

**Routes.** `GET/POST /api/commercial-sales`, `GET/PUT/DELETE /api/commercial-sales/[id]`,
`GET /api/commercial-sales/field-staff`,
`PATCH /api/commercial-sales/[id]/return` — `commercial_sale.read / create / update / delete`.
