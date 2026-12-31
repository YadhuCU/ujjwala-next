# Implementation plan: security deposit on Full sales

**Status:** approved by the user on 2026-12-31. Live since 2026-12-31 (PR 33,
migrations applied). Only the walkthrough PDF, step 13, is open.
**Branch:** `feat/security-deposit`, cut from `origin/main` (`22689e1` or later).
**Repo:** this folder (`Ujjwala/next`), the live demo. Not the `monorepo-test` worktree.

> **For the session doing this work.** This file is the source of truth, not the
> conversation. Re-read it after any context compaction. Tick the boxes in
> section 11 as you finish each step and add a line to section 12 for anything
> you decide or find, so the next reader can carry on from here.

---

## 1. What the client wants

A **Full** sale (database code `SALE`, shown as FULL) sells the gas and leaves the
cylinder with the customer. The customer pays a **security deposit** for that
cylinder. The agency collects it and hands it to the vendor.

- The deposit is **not income**: it must never be in sales, revenue, cost or profit.
  Profit on the gas is unchanged.
- It is typed by hand, **per cylinder**, on Full lines only.
- It is tracked per customer (commercial) or per field staff (domestic).
- Handing it to the vendor is **not** tracked.
- It can be **refunded** when the customer returns the cylinder.
- The reports show it; the profit report gets its own cards.

### Decisions already made (do not ask again)

| Question | Answer |
|---|---|
| Per cylinder or per line? | Per cylinder. 2 × ₹2,050 = ₹4,100 |
| Domestic: whose is it? | The **field staff's**. No customer name or phone. The user accepted that a refund cannot be checked against a house, and will talk to the client |
| Commercial: can it be paid later? | Yes. An unpaid deposit is part of what the customer owes |
| Where does a returned Full cylinder go? | Back to the godown as an **empty** |
| Who can refund? | **Owner and office only**, never field staff |
| Dashboard | Total Revenue excludes deposits. Collections includes them, less refunds paid out |
| Pre-filled rate mixing Full and Refill prices | No separate fix: Rate now means **gas only** for every type |

### Worked example (use it as a test)

2 Full 19 kg, gas ₹2,900, deposit ₹2,000, gas cost ₹2,600, ₹7,000 paid now:

| | |
|---|---|
| Sales (`totalAmount`) | 5,800 |
| Deposit (`depositAmount`) | 4,000 |
| Total to pay | 9,800 |
| Customer owes | 2,800 |
| Gross profit | 600 |

Then 1 cylinder comes back and the refund reduces what they owe: owes 800, deposit
held 2,000, godown empties +1, sales and profit unchanged.

---

## 2. The central design choice

**`totalAmount` stays gas only. The deposit lives in its own `depositAmount`.**

Revenue, profit, sales by type, product wise and the pre-filled rates all read
`totalAmount`, `netTotal` or `salePrice`, so they stay correct **without being
touched**. The places that mean "what the customer has to pay" must add the
deposit. That is the complete list of risk:

| Place | Today | Must become |
|---|---|---|
| `commercial-sale.service.ts` `applyCustomerLedger` / `reverseCustomerLedger` | `total − paid` | `total + deposit − paid` |
| `dom-sale.service.ts` create and update | `paidAmount = totalAmount` | `paidAmount = totalAmount + depositAmount` |
| `commercial-sale-view.tsx` dialog, `report.export.ts` Balance and Paid Toward Earlier Due | `invoiceBalance(total, paid)` | `invoiceBalance(total + deposit, paid)` |
| `commercial-sale-form.tsx` | `grandTotal`, `balanceAfter`, `beyondInvoice` | include the deposit |
| `commercial-sale-update.tsx` | `original.netCharge` | include the deposit |

Without the domestic and `invoiceBalance` rows, a deposit would read as "paid
toward an earlier due".

---

## 3. Database

Write the SQL by hand and apply with `prisma migrate deploy`. **Never run
`prisma migrate dev` here**: the shared dev database has a migration from the
monorepo that this folder does not know, and it would offer to reset it. Check for
drift with `prisma migrate diff`, then run `npx prisma generate` and commit
`src/generated`.

Three migrations, because Postgres will not use a new enum value in the
transaction that adds it:

**a. `…_security_deposit_enums`**
- `"LedgerEntryType"`: `DEPOSIT`, `DEPOSIT_REFUND`, `REFUND_PAID`
- `"ref_type"`: `DEPOSIT_REFUND`

**b. `…_security_deposit`** (additive only)
- `commercial_sale_items.security_deposit`, `dom_sale_items.security_deposit`:
  `DECIMAL(10,2) NULL`, rupees **per cylinder**
- `commercial_sales.deposit_amount`, `dom_sales.deposit_amount`:
  `DECIMAL(10,2) NOT NULL DEFAULT 0`, the sum of `quantity × security_deposit`
- `security_deposit_refunds`:

| Column | Notes |
|---|---|
| `id`, `refund_no` | `SDR-{yyyymmdd}-{00001}`, India date, set after insert like `trNo` |
| `source` | new enum `COMMERCIAL` / `DOMESTIC` |
| `customer_id` | commercial only, `Restrict` |
| `field_staff_id` | domestic only, `Restrict` |
| `product_id` | `Restrict` |
| `quantity`, `unit_amount`, `amount` | `amount = quantity × unit_amount`, computed by the service |
| `settlement` | new enum `CASH` / `CHEQUE` / `DUES`. `DUES` is commercial only |
| `notes` | domestic: the house or customer name |
| `created_by_id`, `created_at` | |
| `reversed_at`, `reversed_by_id` | null while the refund stands |

  Add a CHECK that exactly one of `customer_id` / `field_staff_id` is set and
  matches `source`. Index `(customer_id)`, `(field_staff_id, created_at)`,
  `(source, product_id)`.

**c. `…_security_deposit_permissions`** follows
`20261208090200_field_staff_activity_permissions`: insert the two codes, grant to
system roles and to any role holding `commercial_sale.record_for_others` (that is
the office; keyed on a permission, never a role name), and write the RBAC audit row.

No backfill: the live database had **no** `SALE` lines on 2026-12-31. Re-check
before deploying; existing Full lines would simply have no deposit.

---

## 4. Money ledger (commercial only)

`CustomerPaymentLedger` stays append-only, and
`CustomerBalance.pendingAmount = SUM(amount)` must still hold.

| Event | Rows |
|---|---|
| Sale with a deposit | `SALE_CHARGE +gas`, **`DEPOSIT +deposit`** (only when > 0), `PAYMENT −paid` |
| Edit or delete, reverse phase | the existing `ADJUSTMENT −(gas − paid)`, plus **`DEPOSIT −deposit`** |
| Refund, reduce dues (`DUES`) | **`DEPOSIT_REFUND −amount`** |
| Refund in cash or cheque | **`DEPOSIT_REFUND −amount`** and **`REFUND_PAID +amount`** with `paymentMethod`. Net zero: the money was handed over |
| Refund reversed | the same entry types with the sign flipped and `voidedEntryId` set |

Keep the deposit in its **own** rows, never inside `SALE_CHARGE` or `ADJUSTMENT`:
the customer-wise report builds its Sales figure from those.

Refund rows use `refType DEPOSIT_REFUND`, `refId` = the refund's id. Domestic writes
nothing on this ledger, as today.

---

## 5. Service: `src/module/security-deposit/`

The usual four files and section banners (`CLAUDE.md`, "Anatomy of a module").

- **`getDepositsHeld(tx, …)`** per product: count and amount. Sum of live
  (`isDeleted: false`) `SALE` lines with a deposit above 0, minus refunds not
  reversed. Commercial: for one customer. Domestic: across the agency.
- **`createRefund`**, in one transaction:
  1. Lock first, so two refunds at once cannot both pass: the customer's
     `customer_balances` row, or for domestic the product's `godown_inventory` row
     (`SELECT … FOR UPDATE`).
  2. Refuse more **cylinders** or more **money** than is held for that product.
  3. Insert the refund and set `refund_no`.
  4. `CylinderTransaction`: `CYLINDER_RETURN`, `emptyDelta +quantity`,
     `refType DEPOSIT_REFUND`; and the godown cache `emptyQty += quantity`.
  5. Commercial: the ledger rows above and `CustomerBalance`.
  6. `writeActivity`, new module key `SECURITY_DEPOSIT` ("Security deposit").
- **`reverseRefund`**: never a delete. Refuse if already reversed, or if the godown
  no longer has that many empties. Void the cylinder row (`voidedTxnId`), flip the
  ledger rows, set `reversed_at`, log it.
- **`assertDepositsCoverRefunds`**, exported and called by both sale services after
  an edit or delete has been applied: no product may end with more refunded than
  collected (check the old *and* new customer when the customer changed). Message:
  `Cannot change this sale: its deposit has already been refunded. Reverse the refund first.`

A returned Full cylinder does **not** touch `CustomerCylinderLedger`: a Full
cylinder was never counted as held on rent.

**Customer delete** (`assertCustomerSettled`): also refuse while deposits are held.

**Routes**

| Route | Permission |
|---|---|
| `GET /api/security-deposits/held?source=&customerId=` | `security_deposit.read` |
| `GET /api/security-deposits/refunds?source=&customerId=&from=&to=&page=` | `security_deposit.read` |
| `POST /api/security-deposits/refunds` | `security_deposit.refund` |
| `DELETE /api/security-deposits/refunds/[id]` (reverses) | `security_deposit.refund` |

Add both codes to `PERMISSIONS`, `PERMISSION_REGISTRY` and the office starter role
in `prisma/seed.ts`. **Not** to field staff.

---

## 6. Sale services

Both payload schemas: `securityDeposit` optional number ≥ 0 per line, rounded to
paise. The service **refuses** it on any line that is not `SALE`, computes
`depositAmount` itself, and never trusts a total from the client. Discounts never
apply to a deposit.

- **Commercial:** `writeSaleItems` stores it; `applyCustomerLedger` and
  `reverseCustomerLedger` take the deposit; the activity summary gets "Deposit".
- **Domestic:** `paidAmount = totalAmount + depositAmount` on create and update.
  Sales from before 2026-11-02 have a customer and a deposit of 0; their delete path
  must behave exactly as before.
- Edits work both ways: adding, changing or removing a deposit reposts correctly.

---

## 7. Screens

**Commercial and domestic form**
- A Full line shows **Security deposit (₹ each)** in the slot of the empties box, so
  the row is no wider. Required on Full, 0 allowed, starts empty (typed by hand, no
  pre-fill). Changing the type away from Full clears it.
- Label the price box **Rate (₹, gas only)** on Full lines, so nobody types the
  cylinder price into it.
- Summary: `Gas ₹… + Deposit ₹… = Total to pay ₹…`. Commercial "Balance after this
  invoice" and the advance text include the deposit.
- Commercial Full lines lose "Empties in"; use a Collect line. So `takesEmpties`
  (form) and `assignReturns` (`lib/sale-empties.ts`) become **RENT only**. An
  invoice with a Full line and empties of that size then shows the empties as a
  COLLECT line, in the form, list and report alike. Update their tests.
- Edit mode loads the saved deposit.

**Lists and details:** the list's total shows **total to pay**, with a quiet second
line `incl. ₹4,000 deposit` when there is one (`TwoLines`). Details popup: a deposit
column, and Gas / Deposit / Total to pay in the summary.

**Refund dialog** (one shared component)
- Commercial: button on `/customer-txn/[id]`, next to Record payment. A **Deposit
  held** card per cylinder size sits by the pending amount.
- Domestic: button on `/dom-sales`; pick the field staff; the note box is labelled
  "House or customer name".
- Fields: cylinder (only sizes with a deposit held, with count and amount), how many,
  amount per cylinder (pre-filled with the average held, editable), how it is paid
  back.
- Commercial choices: Cash, Cheque, **Reduce what they owe**. Default to the last
  when the customer owes money, and warn if cash is chosen while they owe, since the
  deposit may never have been paid. A warning, not a block.
- Below the domestic list, a **Deposit refunds** table with a Reverse action. For
  commercial, reversing sits on the customer's transaction list.
- After a write, invalidate customer txn, both sales keys and the new key;
  dashboard and godown are always refreshed (`ALWAYS_INVALIDATE`).

Show friendly names for the new entry types on the customer account ("Security
deposit", "Deposit refund", "Refund paid") and for `DEPOSIT_REFUND` movements in the
godown view (`REFERENCE_LABELS`).

---

## 8. Reports and dashboard

| Report | Change |
|---|---|
| **Profit** | New summary cards **Security deposits collected** and **Deposits refunded**, for the period and category filter. The profit numbers must be identical with and without deposits |
| **Commercial / domestic sale** | New **Deposit** column (`quantity × security_deposit` per line) and tile; same in the Excel export. Total stays gas only so it matches Net Total. Balance uses total + deposit |
| **Customer wise** | New **Deposits** column and tile. Rule becomes Opening + Sales + Deposits − Receipts = Outstanding |
| **Field staff** | Per day: Deposits and Refunds. Cash, Cheque and Total are **after** refunds. Domestic refunds belong to the chosen field staff; commercial ones to whoever recorded them, like account payments. Totals may go negative |
| **Dashboard** | Collections (KPI and trend) minus refunds paid in cash or cheque. Revenue, profit and Sales by Type unchanged |

`report.rollup.ts`: add a `deposit` money event. `DEPOSIT` and `DEPOSIT_REFUND` map
to it with their sign; `REFUND_PAID` maps to a **negative receipt**. A cash refund is
then deposits −x, receipts −x, outstanding unchanged. Note `customerMoneyEvents`
treats any unknown entry type as a **sale** today: handle the three new types
explicitly, or deposits land in Sales.

Date refunds by `createdAt` in India days, as payments are. Scope them like the
collections beside them: commercial on `createdById`, domestic on `fieldStaffId`.

---

## 9. Tests

Failing-first where it guards money. Integration tests assert
`assertGodownMatchesLedger` and `assertBalanceMatchesLedger`.

**Must have**
- The worked example in section 1, both halves.
- Profit report, dashboard revenue and Sales by Type are the same with and without a
  deposit on the same sale.
- Commercial: unpaid deposit is owed; edit (add, change, remove, change type, change
  customer) and delete leave balance and ledger agreeing.
- Domestic: paid = gas + deposit; nothing on the money ledger; collections include it.
- A deposit on a Rent, Refill or Collect line is refused.
- Refund: cash, cheque and dues; too many cylinders; too much money; another
  customer's deposit; two at once.
- Reversal: puts everything back, once only, refused when the empties have gone.
- A sale cannot be deleted or cut down below what was refunded.
- Customer wise reconciles for: sale with deposit, dues refund, cash refund, reversal.
- Field staff day: deposit collected, refund paid, cash after refund.
- Permissions: field staff get 403 on every refund route; office and owner pass.
- `SALE` line and collected empties of the same size show as FULL and COLLECT.

**Browser check** as owner, office and field staff, and at phone width, on a
throwaway local database (never the shared dev one: the monorepo's API reads it and
would fail on the new entry types).

---

## 10. Rules for this work

- **Do not commit, push, deploy or touch Neon until the user says so.** When the
  build is done, show the result and ask.
- This repo is **public**: no secrets, no customer names, no connection strings.
- Integration tests: set `TEST_DATABASE_URL` to the dev URL with `_demo_test` added to
  the database name, built in the shell and never printed. Drop any throwaway
  database you create.
- Do not edit `monorepo-test`. Do not upgrade dependencies here.
- Keep the docs true: `CLAUDE.md`, `docs/modules/{commercial-sale,dom-sale,report,dashboard,customer-txn,README}.md`,
  a new `security-deposit.md`, and `docs/RBAC.md`.
- Tell the user plainly if something in this plan turns out to be wrong.

**Deploying, once approved:** `pg_dump` backup of Neon → `migrate deploy` against the
direct endpoint (all additive, so the running version keeps working) → merge → wait
for Vercel → check. Then update the customer walkthrough PDF in `docs/walkthroughs/`
(untracked, not for this repo).

**Afterwards:** the monorepo (Nest + React) needs the same change. Its Prisma client
must know the new enum values before it reads a database that has them.

---

## 11. Progress

- [x] 1. Migrations, schema, generated client
- [x] 2. `security-deposit` module: held, refund, reverse, guards, permissions, routes
- [x] 3. Commercial sale service, payload, serializer
- [x] 4. Domestic sale service, payload, serializer
- [x] 5. Commercial and domestic forms
- [x] 6. Lists, detail popups, customer account, refund dialog
- [x] 7. Reports, exports, dashboard
- [x] 8. All tests, type-check, lint, build
- [x] 9. Browser check: owner, office, field staff, phone
- [x] 10. Docs
- [x] 11. Shown to the user, approved
- [x] 12. Backup, migrate Neon, merge, deploy, verify
- [ ] 13. Walkthrough PDF

## 12. Notes and decisions while building

_(add a dated line for each)_

- 2026-12-31 — Migrations are `20261231090000/090100/090200`. Proved on a copy of
  `main`'s database (old migrations + old seed): only owner and office got the
  new permissions, one audit row each, no drift.
- 2026-12-31 — The CHECK on `security_deposit_refunds` also refuses `DUES` on a
  domestic refund.
- 2026-12-31 — Locking (section 5): a refund locks the product's
  `godown_inventory` row **first**, then the customer's balance row, for both
  kinds. The sale services write them in that order; the other way round a
  refund and a sale edit could deadlock. The godown row alone also makes a
  refund and an edit or delete of the same deposit wait for each other. Checked
  by removing the lock: three tests fail.
- 2026-12-31 — A refund for **less** than the deposit (a damaged cylinder)
  leaves money behind with no cylinder. A size with no cylinder left is not
  shown as held and does not stop a customer being deleted. The amount offered
  on the next refund is the average held, capped at the highest deposit taken,
  so the left-over is not offered back with a later cylinder.
- 2026-12-31 — Only the **old** customer is checked when an invoice moves to
  another customer: the new one can only gain a deposit.
- 2026-12-31 — Field staff report: "Refunds" is money handed back (cash or
  cheque); a refund off dues moves none. The returned Full cylinder counts in
  "Empties In", which is by definition every empty that came back.
- 2026-12-31 — Customer wise: "Receipt type" ignores refunds and their
  reversals; neither is a way money came in.
- 2026-12-31 — The domestic field staff rule moved to
  `dom-sale.field-staff.ts`, so the sale and the refund share it.
- 2026-12-31 — Deleting a domestic sale did not refresh the list on screen
  (it refreshed purchases instead). Fixed, since the deposits held follow it.
- 2026-12-31 — Tests: this machine has one CPU, so splitting the integration
  suite makes it slower. Run affected files while building.
- 2026-12-31 — Screens: on a desktop the deposit box is labelled "Deposit (₹
  each)", since the full label wrapped to three lines and pushed the box out of
  line; phones and very wide screens show "Security deposit (₹ each)". The
  domestic Refund deposit button is by "Add Domestic Sale".
- 2026-12-31 — The domestic sale routes send money as text (they do not use the
  serializer), so `total + deposit` on the client would join the two instead of
  adding. Everything goes through `totalToPay` / `lineDeposit`, which convert
  first; there is a test for it.
- 2026-12-31 — `customerMoneyEvents` has no default case any more, so a new entry
  type does not compile until someone decides what it is.
- 2026-12-31 — Final run: 374 integration tests (312 before), 227 unit tests (199
  before), type-check, lint and build all pass. Browser check done as owner,
  office and field staff, on a desktop and at 360px, on a throwaway database
  since dropped.
- 2026-12-31 — **This folder's `npm run dev` will fail on this branch** until its
  database has the three migrations: the new columns are not in the shared dev
  database, and were not added there on purpose (section 9).
- 2026-12-31 — Found, older than this work, and **fixed as a separate change after
  the deposit was merged (PR 33)**, at the user's request: editing an invoice with a payment counted that payment again
  in Collections, customer wise and the overdue alert. The user chose: the
  payment stays on the invoice's own day.
- 2026-12-31 — Found with it, and fixed the same way: reversing a payment made on
  an invoice left it on the invoice, so deleting the invoice left the customer
  owing it, and setting paid to 0 charged it twice. The user chose: Reverse also
  brings the invoice's paid amount down.
- 2026-12-31 — Payment fix, final run: 402 integration tests, 235 unit tests,
  type-check, lint and build pass; checked in a browser. No migration.
- 2026-12-31 — **Before deploying the payment fix** (read-only, on Neon): count payments already
  reversed on an invoice the old way. Expect 0, as in the local dev database. If
  there are any, the invoice still shows them as paid and has to be put right by
  hand first:
  `SELECT count(*) FROM customer_payment_ledger r JOIN customer_payment_ledger p ON p.id = r.voided_entry_id WHERE p.entry_type = 'PAYMENT' AND p.ref_type = 'INVOICE';`
