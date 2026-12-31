# dom-sale

**Purpose.** A field staff member's round. They go door to door: each line is
**RENT** (a full cylinder out, the empties actually handed back counted in),
**REFILL** (an even swap, full for empty, nothing to count — added 2026-11-20)
or **SALE** (a cylinder sold outright, nothing back), paid in full at each door. **There is no
customer.** Changed 2026-11-02; before that a domestic sale was charged to a
customer and moved their cylinder holding (see "Sales from before" below).

**Files.** `src/module/dom-sale/*` · UI `src/app/(dashboard)/dom-sales/` · tests
`dom-sale.service.integration.test.ts`, `dom-sale.payload.schema.test.ts`

**Models.** `DomSale { …, customerId Int? (old sales only), fieldStaffId Int?
→ User ("DomSalesFieldStaff"), createdById, … }`. `DomSaleItem { domSaleId,
productId, stockId, quantity, salePrice, netTotal, saleType (CommercialSaleType,
default SALE), cylindersDispatched, emptiesCollected }`. Migration
`20261102165209_dom_sale_field_staff` made `customer_id` nullable, added
`field_staff_id` and backfilled it from `created_by_id`.

**Field staff — who the sale belongs to.** `fieldStaffId` is whose round it
was; `createdById` is who typed it in (often the office). Decided by the scope
pair `SCOPES.DOMESTIC_SALE` (`domestic_sale.read.all` / `.read.own`):
- **all** (the office, the owner): the form shows a Field staff dropdown and the
  payload must carry `fieldStaffId`; `assertIsFieldStaff` requires an active,
  undeleted user holding `domestic_sale.create` through a role (a system role
  counts). Same `fieldStaffWhere` feeds `GET /api/dom-sales/field-staff`, so the
  dropdown never offers someone the server would refuse.
- **own** (field staff): no dropdown; `resolveFieldStaff` records the actor.
  Naming anyone else is a `ForbiddenError`, not silently overridden.
- Lists, single reads, updates and deletes scope on **`fieldStaffId`**
  (`scopeFilter(actor, scope, "fieldStaffId")`), so a field staff member sees
  rounds the office entered for them. An own-scope `fieldStaffId` filter is
  ignored.

**Money.** `paidAmount = totalAmount + depositAmount`, always (until 2026-12-31
there was no deposit, so it was `totalAmount`) — the payload has no paid amount
and no customer (zod strips both if a stale client sends them). Nothing is
written to `CustomerPaymentLedger` / `CustomerBalance`. A discount above the
subtotal is refused. `trNo = DOM-{yyyymmdd}-{00001}`, India date. The dashboard
counts a customer-less domestic sale's `paidAmount` as collections, because that
cash never reaches the money ledger the collections figure reads.

**Security deposit** (2026-12-31). A SALE (Full) line carries `securityDeposit`,
rupees per cylinder; `depositAmount` is their sum and the discount never touches
it. `totalAmount` stays gas only. The deposit belongs to the field staff's round,
since there is no customer, and is refunded from this page by the owner or office
(`security-deposit.md`). An edit or delete is refused once it has been refunded.

**Cylinders.** Fulls out grouped per (product, kind): `RENT_DELIVERY` for RENT,
`SALE_OUT` for SALE, filled `−q`; `REFILL` for REFILL, filled `−q` **and empty
`+q` on the same row**. Empties counted on RENT lines: `CYLINDER_RETURN`, empty
`+q`. Godown: filled −q, empty +collected +swapped. Empties are RENT-only and
at most the line's quantity (payload refine); a REFILL line carries
`emptiesCollected = 0` and `cylindersDispatched = 0`. **No custody** — nothing is written to
`CustomerCylinderLedger`.

**Reversal (update / delete).** `reverseCylinderTransactions` voids every row
the sale wrote — keyed on `RefType.DOMESTIC_SALE`, since a commercial invoice
can carry the same number (see the 2026-11-26 note in `CLAUDE.md`) — and undoes each row's own godown movement, filled and empty;
then `Stock.quantity` is restored. Update reposts with the new lines and keeps
the field staff unless the office names another.

**Sales from before (customer-linked).** Rows with a `customerId`:
- **Cannot be edited** (`assertNotCustomerSale`) — reposting in the new shape
  would drop the customer charge and wipe what they owe. The edit page says so
  and disables Save. Delete, then re-enter.
- **Delete** reverses them fully: `reverseCustomerLedger` (one `ADJUSTMENT` for
  total − paid) and the customer's holding from what each line recorded
  (`resolveOriginalCustody`, `cylindersDispatched − emptiesCollected`).
  `assertReversalKeepsCustody` refuses if those cylinders have since come back.

**Types offered** (2026-12-31, the client's list): **REFILL and FULL** (`SALE` in
the database); a new line starts on REFILL (`DEFAULT_DOMESTIC_SALE_TYPE`), so a
swap left on the default still counts its empty. RENT is no longer offered on a new line; the server still posts
it, and an old RENT line keeps it in the edit form. When fewer empties come back
than fulls go out, the round is entered as REFILL for the ones swapped and FULL
for the rest.

**List** (2026-12-30). Item, Type, Qty and Empties in are columns of their own,
from the same `saleLineColumns` as commercial; a REFILL line shows one empty per
cylinder even though it stores `emptiesCollected = 0`.

**Form (`dom-sale-form.tsx`).** Field staff (dropdown or the user's own name) ·
Discount · Notes · Payment type; lines Stock | Type | Qty | Empties back | Price |
Total. RENT sets "Empties back" to the quantity and re-syncs on quantity change;
SALE sets 0 and shows **Security deposit (₹ each)** in that place, required but 0
is allowed. The total to pay is subtotal − discount + deposit, "Collected in
full". The
selected stock label reads the live `formField.value` (`_platform.md`).

Under the list, whoever holds `security_deposit.read` sees the **Deposit refunds**
table, with Reverse; the Refund deposit button is by Add.

**Caveat.** Domestic does not check `GodownInventory.filledQty` before selling —
only the batch's `Stock.quantity`. If batches and godown drift (manual
corrections), a sale could push `filledQty` negative.

**Routes.** `GET/POST /api/dom-sales`, `GET/PUT/DELETE /api/dom-sales/[id]` —
`domestic_sale.read / create / update / delete`, scoped as above.
`GET /api/dom-sales/field-staff` — `domestic_sale.create` + `.read.all`. Who
counts as field staff is `dom-sale.field-staff.ts`, shared with deposit refunds.
