# activity

**Purpose.** The owner's activity log (2026-12-08): every create, edit and
delete across the modules, with the document's number and a short account of
what changed, plus every sign-in and failed sign-in. Recording starts at
go-live; there is no history before it.

**Files.** `src/module/activity/{activity.modules,activity.payload.schema,activity.service,activity.serializer,activity.summary}.ts`
· UI `src/app/(dashboard)/activity-log/` · tests `activity.service.integration.test.ts`,
`activity.summary.test.ts`, plus one activity assertion in each instrumented
service's integration test.

**Model.** `ActivityLog { action CREATE|UPDATE|DELETE|SIGN_IN|SIGN_IN_FAILED,
module (an ACTIVITY_MODULES key), entityId?, reference?, summary?, actorId?
(SetNull), actorName?, createdAt }`. **Append-only** — nothing updates or
deletes an entry. `actorName` is denormalised so an entry outlives the account;
for a failed sign-in by an unknown username it holds the username tried.

**Writing.** `writeActivity(tx, entry)` takes the transaction client first, like
`writeRbacAudit` and `writeStockAdjustment`, so the entry commits — and rolls
back — with the change. Every service write calls it inside its own
`$transaction`. Services that did not know the acting user take a trailing
optional `userId`, passed by the route.
- `reference` is what a person calls the record: a sale's `trNo`, a purchase's
  invoice number, a customer's or product's name, a stock batch number.
- `summary` comes from `activity.summary.ts`: `describeChanges` lists changed
  fields only (`Total ₹4,500.00 → ₹4,200.00`), `describeFields` a record's
  headline figures. Passwords and hashes are never included.
- `createStockAdjustment` logs; `writeStockAdjustment` does not — a purchase's
  or a stock batch's own entry already covers the posting it makes.
- Sign-in (`src/lib/auth.ts` `authorize`) logs `SIGN_IN`, or `SIGN_IN_FAILED`
  with "Unknown username" / "Wrong password" / "Account inactive". A logging
  failure there is swallowed: it must never block a sign-in.

**Reading.** `GET /api/activity-logs` (filters `actorId`, `module`, `action`,
`from` / `to` as India days, `page`, `limit`; newest first, `ApiResponse` with
`meta`) and `GET /api/activity-logs/actors` (people who have an entry, for the
filter). Both gated on `activity_log.read`, which no starter role holds — the
owner has it through the system role.
