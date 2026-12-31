# security-deposit

**Purpose.** A Full sale sells the gas and leaves the cylinder with the customer,
who pays a **security deposit** for it. The agency holds that money and gives it
back when the cylinder returns. Added 2026-12-31. A deposit is **not income**: it
is never in sales, revenue, cost or profit. Handing it on to the vendor is not
tracked.

**Files.** `src/module/security-deposit/*` · UI
`src/app/(dashboard)/_components/{deposit-refund-dialog,deposit-refunds-table,reverse-refund-alert}.tsx`,
used by `/customer-txn/[id]` and `/dom-sales` · tests
`security-deposit.{service,routes}.integration.test.ts`,
`security-deposit.{rules,payload.schema}.test.ts`,
`report/report.deposits.integration.test.ts`

**The rule everything rests on: `totalAmount` stays gas only.** The deposit is in
its own `depositAmount` beside it, on both `CommercialSale` and `DomSale`.
Whatever reads sales (`totalAmount`, `netTotal`, `salePrice`) is right without
knowing deposits exist. Whatever means "what the customer has to pay" must use
`totalToPay` (`security-deposit.rules.ts`), or a paid deposit reads as money
toward an earlier due.

**Where a deposit is recorded.** On the sale line: `securityDeposit`, rupees
**per cylinder**, `SALE` lines only. The sale services save it, refuse it on any
other line (`assertDepositOnFullOnly`) and work out `depositAmount` themselves
(`depositTotal`). No discount applies to it.

| | Commercial | Domestic |
|---|---|---|
| Whose it is | the customer's | the field staff member's round; no customer |
| Paid later? | Yes, it is part of what they owe | No, `paidAmount = totalAmount + depositAmount` |
| On the money ledger | `DEPOSIT` rows | nothing |

**What is held is never stored.** `getDepositsHeld(tx, owner)` works it out per
cylinder size: the deposits on live `SALE` lines less the refunds that stand —
for one customer, or (domestic) across the agency. So an edit, a delete or a
reversal cannot leave a stale count. A size with no cylinder left is not listed.

**Model.** `SecurityDepositRefund { refundNo SDR-{yyyymmdd}-{00001}, source
COMMERCIAL|DOMESTIC, customerId?, fieldStaffId?, productId, quantity, unitAmount,
amount, settlement CASH|CHEQUE|DUES, notes, createdById, reversedAt?,
reversedById? }`. The database checks that a commercial refund names a customer
and a domestic one a field staff member, never both, and that `DUES` is
commercial only.

**Refund (`createRefund`)**, one transaction:
1. `lockDeposits`: the product's godown row, then the customer's balance row —
   the order the sale services write them in, so the two cannot deadlock. It
   makes two refunds, or a refund and a sale edit, of the same deposit wait for
   each other.
2. `assertDepositHeld`: no more cylinders and no more money than is held.
3. The refund row, then its number.
4. `CYLINDER_RETURN` (empty `+q`, `refType DEPOSIT_REFUND`) and the godown cache.
   `CustomerCylinderLedger` is **not** touched: a Full cylinder was never counted
   as held on rent.
5. Commercial only, the money ledger:

| Event | Rows | Balance |
|---|---|---|
| Sale with a deposit | `SALE_CHARGE +gas`, `DEPOSIT +deposit`, `PAYMENT −paid` | `gas + deposit − paid` |
| Edit or delete, reversed | `ADJUSTMENT −(gas − paid)`, `DEPOSIT −deposit` | the opposite |
| Refund off dues | `DEPOSIT_REFUND −amount` | `−amount` |
| Refund in cash or by cheque | `DEPOSIT_REFUND −amount`, `REFUND_PAID +amount` with its method | none: the money was handed over |
| Refund reversed | the same rows with the sign flipped and `voidedEntryId` set | the opposite |

A deposit never goes inside `SALE_CHARGE` or `ADJUSTMENT`: the customer wise
report builds its Sales from those.

**Reversal (`reverseRefund`)** — a refund is never deleted. Refused if already
reversed, if the customer has since been deleted, or if the godown no longer has
that many empties. Voids the cylinder row, flips the ledger rows, sets
`reversedAt`.

**Guards elsewhere.**
- `assertDepositsCoverRefunds` runs at the end of an edit or delete in both sale
  services: a sale whose deposit has been refunded cannot lose it. Reverse the
  refund first. If another live sale still covers the refund, it goes through.
- A customer cannot be deleted while a deposit is held for them.

**Worked example** (a test): 2 Full 19 kg, gas ₹2,900, deposit ₹2,000, ₹7,000
paid. Sales 5,800, deposit 4,000, total to pay 9,800, owes 2,800. One comes back
and the refund comes off their dues: owes 800, deposit held 2,000, godown empties
+1, sales and profit unchanged.

**Refund dialog.** One component for both. It lists the sizes with a deposit
held, offers the average held per cylinder (`suggestedRefund`: rounded down, and
never above the highest deposit taken, so what was kept back on a damaged
cylinder is not offered with a later one), and asks how it is paid back. For a
customer who owes money it starts on "Reduce what they owe", and warns if cash or
cheque is picked, because the deposit may never have been paid. A warning, not a
block. A domestic refund names the field staff, and its note is the house or
customer name.

**Known limit.** A domestic refund cannot be
checked against a particular house: a domestic sale has no customer. Only the
agency-wide total held for that size limits it.

**Reports.** See `report.md` and `dashboard.md`. In short: a Deposit column on
the commercial and domestic sale reports, Deposits on customer wise, Deposits and
Refunds per day on field staff, two cards on profit, and Collections on the
dashboard includes deposits less what was refunded in cash or by cheque.

**Routes.**
| Route | Permission |
|---|---|
| `GET /api/security-deposits/held?source=&customerId=` | `security_deposit.read` |
| `GET /api/security-deposits/refunds?source=&customerId=&from=&to=&page=` | `security_deposit.read` |
| `POST /api/security-deposits/refunds` | `security_deposit.refund` |
| `DELETE /api/security-deposits/refunds/[id]` (reverses) | `security_deposit.refund` |

Owner and office only. Migration `20261231090200_security_deposit_permissions`
gave both to system roles and to roles holding `commercial_sale.record_for_others`.
