# dashboard

**Purpose.** One aggregate screen: commercial cylinder position first (the
19 kg leading), then quick actions, then — over a period the viewer picks —
headline figures, trends and revenue by product, with low stock and commercial
alerts.

**Files.** `src/module/dashboard/*` (`dashboard.period.ts` resolves periods,
`dashboard.featured.ts` picks the leading cylinder) ·
UI `src/app/(dashboard)/dashboard-client.tsx` + `_components/`
(`period-picker`, `period`, `godown-preview`, `quick-actions`, `kpi-cards`,
`trend-charts`, `product-breakdown`, `low-stock`, `commercial-alerts`) · tests
`dashboard.service.integration.test.ts`, `dashboard.period.test.ts`

**Periods (2026-11-20).** `view = day | month | year`, **month by default**.
`resolvePeriod(view, from?, to?)` turns picked dates into whole buckets, in
India dates: day = any range, one bucket per day (default last 30 days); month =
whole months, one bucket per month (default last 12, ending this month); year =
whole years (default last 5). Too many buckets (400 / 120 / 50) or start after
end is a 400. The response echoes `period { view, from, to, currentLabel }` and
the picker shows that, so a month view always reads as whole months. Every
figure covers the period and every chart has one bar per bucket; the KPI
subtitle calls out the current bucket ("Today" / "This month" / "This year",
`kpis.currentRevenue`). Clicking a bar drills in: a year opens its months, a
month its days (`drillInto`).

The picker sits between Quick Actions and the headline figures (since
2026-12-30, a client request): directly above what it changes, under a
"Business overview" heading that says the range. The hero, the cylinder
position and the quick actions above it do not follow the period. A role with
none of the period cards gets no picker.

**19 kg first (2026-12-30).** It is most of what the agency sells, so the
cylinder position card's three large tiles (filled, empty, with customers) are
the **19 kg's own**; the other sizes and an "All commercial" total follow in a
small table. `splitFeatured` finds it by the product's `weight`, else by the
"19 KG" in its name (weights are blank on production). Fixed rather than "best
seller", so the card never swaps under the reader; with no 19 kg product, the
size the agency owns most of leads.

**Cards are permissions.** `dashboard.cylinder_position`, `.kpis`,
`.revenue_trend`, `.sales_by_type`, `.product_breakdown` (also needs
`dashboard.financials`), `.low_stock`, `.commercial_alerts`. The service
returns `cards { … }` booleans and skips the queries for cards not held; the
client renders from `cards`. Migration
`20261120090000_refill_card_permissions_money_discount` granted each card to
roles that already saw it (and Cylinder position to every `dashboard.read`
role), audited as `ROLE_UPDATED` by "Migration: dashboard card permissions".

**Service `getDashboard({ view?, from?, to? }, actor)`.**
- Scope `SCOPES.DASHBOARD` applied to sales, expenses and payment-ledger
  collections; **not** to customer count or low stock. Domestic sales scope on
  `fieldStaffId` (whose round), the rest on `createdById`.
- **Collections** = `paidAmount` of every live sale, on the sale's own day,
  **plus** payments taken on a customer's account (`PAYMENT`, `refType MANUAL`,
  not reversed). Until 2026-12-31 it added up every PAYMENT row, which counted a
  payment again each time its invoice was edited and kept a reversed one
  (`customer-txn.md`). A payment corrected later corrects the invoice's day, as
  revenue does; money that arrives later belongs in Record Payment. Both include security deposits (2026-12-31),
  so refunds handed back in cash or by cheque come off, in the KPI and the trend;
  one taken off a customer's dues moved no money. Revenue, profit and Sales by
  type never see a deposit.
- Returns `scope` and `canSeeFinancials` **instead of a role name**.
- `kpis`: totalRevenue, totalProfit (revenue − cost − expenses), totalExpenses,
  totalCollections, totalQtySold, customerCount, currentRevenue, invoice counts.
  `trend[]` (bucket `date` key), `productBreakdown[]`, `lowStock[]`.
- **Sales by type is value, not invoice counts** (since 2026-12-30):
  `trend[].comSales / domSales / arbSales` are rupees, net of discount, and add
  up to that bucket's `revenue`. The invoice count stays in `kpis`.
- Recent Transactions was removed on 2026-11-20 (a client request).

**`getCylinderPosition()`** — `GET /api/dashboard/cylinders`
(`dashboard.read` + `dashboard.cylinder_position`). The godown status filtered
to **COMMERCIAL** products only, with its own totals. Served here so the card
can be granted without `stock.read`; the "Full view" link to `/godown` only
shows to holders of `stock.read`.

**`getCommercialAlerts({ cylinderDays, paymentDays })`** — `GET
/api/dashboard/alerts` (`dashboard.read` + `dashboard.commercial_alerts`).
Both thresholds default to 30, are typed into each card's header, debounced,
and remembered per browser in `localStorage`. High balance accounts has no
threshold (top 5). Pending payments times a balance from the customer's last
payment that still stands (a reversed one does not count; one on an invoice is
dated by the invoice, so editing an old invoice does not make its debt look
freshly paid); a customer who
has never paid is timed from the first charge that started the debt and comes
back with `neverPaid: true` — never as 0 days, which once hid exactly the
longest debts. Pending empty cylinders works the same way
(`custodyTimelines`): days since the customer's last return — a collection on
any invoice (`CommercialSaleReturn`), a return against one line (that line's
`updatedAt`), or empties on a pre-2026-11-02 domestic sale — and for a customer
who has never returned one, since the opening holding or first rental, with
`neverReturned: true`. It reads the documents, not `CylinderTransaction`,
whose `refId` is shared by every invoice type.

**Client.** Revenue / Net Profit / Total Expenses tiles and the profit/expense
bars need `canSeeFinancials`; Collections always shows. Revenue & profit trend
is a grouped bar chart. The page keeps the previous figures (dimmed) while a
new period loads.

**Freshness.** Every mutation refreshes `dashboard` (all three queries live
under that key) and `godown` (`use-api.ts` `ALWAYS_INVALIDATE`).

**Open client requests** (`TODO.md`): rename "Revenue" to "Sale", cash/cheque
split in Collections, expense/profit pies, per-card export.

**Route.** `GET /api/dashboard?view&from&to` — `dashboard.read`.
