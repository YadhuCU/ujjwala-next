# Migration plan: Next.js → NestJS API + React SPA (monorepo)

**Status:** proposal, not started. **Written:** 2026-12-09.

**Why:** today the app runs on Vercel as a preprod demo. Production will run on a
dedicated server, and on that server we want a separate NestJS API and a React
single-page app (SPA) in one repository. For the React side we follow
`react-spa-blueprint`: Vite, TanStack Router/Query/Table, Axios, Zustand,
react-hook-form + zod, Tailwind v4 + shadcn.

**What must not change:** everything in `CLAUDE.md` under *Domain rules* and
*RBAC* still applies, word for word:

- the append-only ledgers;
- void-and-repost corrections;
- the godown and balance invariants;
- server-side permission checks that re-read the database;
- India business days.

This migration changes the plumbing around the business logic, not the logic.

---

## 1. Principles

1. **The business logic moves once and is never rewritten.** The 19 folders in
   `src/module/` import nothing from Next.js. They move into a shared package,
   and both the old Next app and the new Nest API call the *same* code. A
   number shown by one is the number shown by the other.
2. **The API contract stays the same.** Nest serves the same URLs (`/api/...`)
   with the same request bodies and the same `ApiResponse<T>` /
   `{ summary, data, pagination }` shapes. Then the port can be checked
   mechanically, and the front end's `api-client.ts`, `query-keys.ts` and
   `query-options.ts` carry over almost unchanged.
3. **The current app keeps working at every step.** The Next app stays deployable
   until cutover. Each phase ends with green CI, and nothing is done as one big
   switch-over.
4. **During the migration, logic changes go into the shared package only.** A fix
   to a service then reaches both apps. New *screens* wait, or are built in the
   SPA only.
5. **The integration tests carry over, not their pass rate.** The 20
   `*.integration.test.ts` suites test services directly, so they move with the
   services and must stay green unchanged. That is how we know the logic did not
   move.

---

## 2. Target layout

```
ujjwala/
├── apps/
│   ├── next/          the current app, moved as-is; deleted after cutover (phase 9)
│   ├── api/           NestJS: controllers, guards, filters, interceptors, auth
│   └── web/           Vite + React SPA (react-spa-blueprint layout)
├── packages/
│   ├── db/            prisma/schema.prisma, migrations, seed, generated client
│   ├── core/          src/module/* services + serializers, access-scope, rbac,
│   │                  errors, business-day, invoice-balance, soft-delete,
│   │                  legacy export/import scripts, src/test factories
│   └── shared/        browser-safe only: permission catalogue, payload + form
│                      zod schemas, ApiResponse + *Response types, enums,
│                      business-day helpers the client uses
├── pnpm-workspace.yaml
└── turbo.json         lint / typecheck / test / build pipeline with caching
```

Rule: **`packages/shared` must never import Prisma's runtime, `pg`, `bcryptjs` or
`node:*`.** It is bundled into the browser. Server-only code goes in `core` or `db`.

---

## 3. Phases

Each phase lists what to do, how to know it is finished, and a rough effort for
one developer. The estimates are for planning, not commitments.

### Phase 0: Decisions and preparation (1–2 days)

| Decision | Recommendation |
|---|---|
| Package manager | pnpm workspaces, plus Turborepo for cached builds |
| Node | 22 LTS on both the server and CI |
| Database in production | **Self-hosted PostgreSQL 17** on the server (or a managed one nearby). If self-hosted, backups are ours: nightly `pg_dump` plus WAL archiving with pgBackRest, copied off the server, and a restore that has actually been tested. |
| Process manager | pm2 (simple) or Docker Compose (repeatable). Pick one. |
| How the browser reaches the API | **Same origin**: nginx serves the SPA and forwards `/api` to Nest. No CORS, and cookies work. |
| Auth model | Short-lived access token (15 min) kept in memory and sent as `Authorization: Bearer`, plus a rotating refresh token (7 days) in an `httpOnly; Secure; SameSite=Strict` cookie scoped to `/api/auth`. This matches the blueprint's Axios refresh queue. |

Do these on the current Next app first, since it stays live during the
migration:

- [ ] Upgrade the dependencies `npm audit` flags. These include Next 16.5.x,
      next-auth, axios, zod and prisma.
- [ ] Add a sign-in attempt limit.

### Phase 1: Monorepo with no behaviour change (2–3 days)

1. Create the workspace and move the current app into `apps/next` unchanged.
2. Extract the packages:
   - `packages/db`: `prisma/` and `src/generated/`.
   - `packages/core`: `src/module/*` services and serializers, plus
     `src/lib/{prisma,rbac,access-scope,errors,business-day,invoice-balance,soft-delete,log}`.
   - `packages/shared`: `src/lib/permissions.ts`, `src/lib/response.ts` (types
     only), every `*.payload.schema.ts` (19), every `*.form.schema.ts` (14), and
     the `*Response` types the client uses.
3. Separate types from runtime code:
   - About 40 client files import types from serializers or services. Make each
     one an `import type`.
   - `api-client.ts` imports `GodownStatusResponse` from `godown.service`. Move
     that type into `shared`.
   - Enums go through `packages/db`'s `enums` export, which is browser-safe.
4. Move `src/test/*` (env guard, factories, global setup) into `packages/core`,
   and the integration tests with their services. Keep the `_test` database-name
   guard.
5. Each package needs path aliases in its own `tsconfig`. Replace `@/lib/...` with
   package imports (`@ujjwala/core`, `@ujjwala/shared`).

**Done when:** CI runs through Turborepo and is green: lint, type-check, all 23
unit and 20 integration suites, the Next build, and a fresh migrate + seed. The
Next app deploys and behaves exactly as before.

### Phase 2: Nest API foundation (4–6 days)

Build the plumbing once. Every module plugs into it.

| Piece | Replaces | Notes |
|---|---|---|
| `ConfigModule`, settings checked by zod | `process.env` reads | Refuse to start if `DATABASE_URL`, `JWT_SECRET` or other required settings are missing. |
| `PrismaModule` / `PrismaService` | `src/lib/prisma.ts` | Keep the transaction timeouts (`maxWait: 10s`, `timeout: 20s`) and the IPv4-first DNS pin. |
| Global `AppExceptionFilter` | `routeErrorHandler` | `AppError` → its status; `ZodError` → 422; Prisma P2002 → 409, P2025 → 404, P2003 → 400. Same error body. |
| Global `ResponseInterceptor` | `formatResponse` | Wraps in `ApiResponse<T>`. Report routes opt out (`@RawResponse()`), because they return `{ summary, data, pagination }`. |
| `ZodValidationPipe` (`nestjs-zod`) | `Schema.parse(await request.json())` | Reuses the payload schemas from `packages/shared` unchanged. **Do not** switch to class-validator. |
| `AuthModule`: `passport-local` + `@nestjs/jwt` | next-auth credentials + JWT | `POST /api/auth/login`, `/refresh`, `/logout`, `GET /api/auth/me`. Same bcrypt hashes, so nobody's password changes. Write the `SIGN_IN` / `SIGN_IN_FAILED` activity entries with the same reasons. Rotate refresh tokens and store their hashes so a reused token revokes the family. |
| `JwtAuthGuard` + `PermissionsGuard`, `@RequirePermissions()` | `withAuth(handler, [...])` | Keep the semantics exactly: a bare list means **all**; `{ anyOf }` / `{ allOf }`; the owner (`isSystem`) passes everything; `loadRbacCached` re-reads the database on every request; a deactivated user or one with no roles gets 401. |
| `@CurrentActor()` decorator | the `AuthActor` passed to handlers | Same shape (`userId`, `permissions`, `isOwner`), so service calls do not change. |
| `@nestjs/throttler` | *(missing today)* | 5 failed sign-ins per username+IP per 15 min; a looser limit globally. |
| `helmet` | *(missing today)* | Security headers. nginx adds HSTS. |
| `nestjs-pino` | `console.error` in `log.ts` | Structured logs and a request id. Never log the body of an auth request. |
| `GET /api/health` | — | Checks the database. For uptime monitoring and the deploy script. |

**Tests:** Vitest with `unplugin-swc`. esbuild cannot emit decorator metadata,
so without it dependency injection and the guards fail only inside the tests.
Add a `supertest` e2e suite for the guard rules:

- signed out;
- missing permission;
- `anyOf`;
- owner bypass;
- deactivated mid-session;
- revoked permission takes effect within the cache TTL;
- zero roles;
- refresh rotation and reuse;
- login throttling.

**Done when:** `apps/api` starts, `/api/health` passes, a user can sign in, and
the guard e2e suite is green in CI.

### Phase 3: Port the API, one module at a time (6–10 days)

For each module, make a controller that does what the route file does: same
URL, same permission requirement, same service call, same status code and
message. The 64 route files map like this:

| Order | Module | Routes |
|---|---|---|
| 1 | location, vendor, product, customer | `locations`, `vendors`, `products`, `customers` (+ `[id]`) |
| 2 | role, permissions, users | `roles`, `roles/[id]`, `roles/audit`, `permissions`, `users`, `users/[id]` |
| 3 | purchase, stock, stock-adjustment, godown | `purchases` (+ `[id]`, `[id]/prices`), `stock` (+ `[id]`), `stock-adjustments` (+ `[id]`), `godown`, `godown/movements` |
| 4 | sale-rate, dom-sale, arb-sale, commercial-sale | `sale-rates`, `dom-sales` (+ `[id]`, `field-staff`), `arb-sales` (+ `[id]`), `commercial-sales` (+ `[id]`, `[id]/return`, `field-staff`) |
| 5 | customer-txn, expense | `customer-txn/[id]/{balance,transactions,payments,payments/[paymentId]}`, `expenses` (+ `[id]`) |
| 6 | reports (10 + exports) | `reports/{arb-sale,commercial-sale,dom-sale,purchase,expense,customer-wise,product-wise,profit,field-staff}` each with `/export`, plus `field-staff/staff`. Exports return `StreamableFile` with the same `Content-Type` and `Content-Disposition`. |
| 7 | dashboard, activity | `dashboard`, `dashboard/{alerts,cylinders}`, `activity-logs`, `activity-logs/actors` |

Checklist for each module:

- [ ] Copy the permission requirement from the route file verbatim.
- [ ] Every mutating endpoint passes the acting user id to the service,
      including DELETE.
- [ ] Add an e2e test for each endpoint: allowed, forbidden, and the response
      shape.
- [ ] **Compare with the old app.** A script sends the same requests to
      `apps/next` and `apps/api` against one test database and diffs the JSON.
      The services are shared, so any difference is a plumbing bug.

**Done when:** all 64 routes are served by Nest, the comparison script shows no
differences, and the e2e suite is green.

### Phase 4: SPA foundation (3–4 days)

Scaffold `apps/web` with the blueprint's `STARTUP.md`, then carry over:

| Piece | From | To |
|---|---|---|
| Theme tokens | `src/app/globals.css` | `src/index.css` (unchanged; Tailwind via `@tailwindcss/vite`) |
| shadcn primitives | `src/components/ui/*` | `src/components/ui/*` (remove `"use client"`) |
| Font | `next/font/google` Inter | `@fontsource-variable/inter` |
| Light/dark theme | `next-themes` | keep it (it works outside Next) or move to a Zustand store |
| HTTP client | `api-client.ts` (Axios) | `src/api/client.ts`: base URL `/api`, bearer token, a refresh queue on 401, sign-out when the refresh fails. Blob downloads for the exports stay as they are. |
| Query layer | `query-keys.ts`, `query-options.ts`, `use-api.ts` | moved almost unchanged; keep every `invalidateKeys` list |
| Session | `SessionProvider` + `useSession` (16 uses) | Zustand `useAuth` store, filled by `GET /api/auth/me`, refetched every 60 s and on window focus (same as today's `refetchInterval`) |
| Sign-in check | `src/proxy.ts` | `beforeLoad` on `routes/_app/route.tsx` sends the user to `/login` |
| Permission gate | `<ProtectedPage>` (52 pages), `usePermission` | Route `beforeLoad` permission check plus the same `usePermission` hook reading from `useAuth`. It is still cosmetic; the guard on the API is the real check. |
| App shell | `(dashboard)/layout.tsx`, sidebar, navbar | `routes/_app/route.tsx` with the same components |
| Errors / loading | `error.tsx`, `loading.tsx` | the route's `errorComponent` / `pendingComponent` |
| Settings | `process.env` | `import.meta.env` plus `window._env_`, set when the server starts |

**Done when:** sign-in, sign-out, a token refresh and the empty app shell work
against `apps/api`, with the sidebar showing the right links for the owner,
office staff and field staff.

### Phase 5: Port the screens, one module at a time (12–18 days)

There are 55 pages, ported in the same order as phase 3. Most of the work is
mechanical:

| Next.js | TanStack Router |
|---|---|
| `app/(dashboard)/products/page.tsx` | `routes/_app/products/index.tsx` |
| `products/add/page.tsx` | `routes/_app/products/add.tsx` |
| `products/[id]/edit/page.tsx` | `routes/_app/products/$id.edit.tsx` |
| `useRouter().push("/x")` (82) | `useNavigate()({ to: "/x" })` |
| `router.back()` | `useRouter().history.back()` |
| `useParams()` (28) | `Route.useParams()` |
| `usePathname()` (7) | `useLocation().pathname` |
| `<Link href>` (30) | `<Link to>` |
| `next/image` (3) | `<img>` |
| `"use client"` (167) | delete |
| report filter state | `validateSearch` with zod, so filters live in the URL and survive a reload (an improvement, optional) |

The components (`*-view.tsx`, `*-create.tsx`, `*-update.tsx`, `*-form.tsx`),
the forms and their zod schemas move with only those edits.

Watch for:

- **Picked dates.** They must still go out with `format(date, "yyyy-MM-dd")`,
  never `toISOString()`. Add `date-fns-tz` wherever the client works out an
  India date.
- **Excel exports.** They must still download through the blob path.
- **Server code in the browser.** If any page imports runtime code from `core`,
  the bundle pulls in Prisma. The build should fail on it; add an ESLint
  `no-restricted-imports` rule for `@ujjwala/core` and `@ujjwala/db` inside
  `apps/web`.

**Done when:** every screen in `docs/DEMO-WALKTHROUGH.md` works in the SPA
against Nest, for each of the three seeded roles.

### Phase 6: Server and CI (3–5 days)

Server (Ubuntu LTS):

- **nginx:**
  - TLS with certbot and HSTS.
  - Serve `apps/web/dist` with `try_files $uri /index.html`.
  - Long cache for hashed assets; `no-cache` for `index.html`.
  - `location /api` forwards to `127.0.0.1:3001`.
  - gzip/brotli.
  - `client_max_body_size` sized for the largest form.
- **API process:**
  - Nest runs under pm2 (or Docker) with `TZ=UTC`, the same as Vercel and the
    tests. `business-day.ts` handles India time.
  - Run **one API instance** to start with. The RBAC cache and
    `invalidateRbac` are per process. With several instances, a revoked
    permission takes up to the cache TTL (about 30 s) to reach the others. If
    we scale out, move the cache to Redis or accept the TTL.
- **Deploy script:**
  1. Build.
  2. `prisma migrate deploy`.
  3. Switch the `current` symlink to the new release.
  4. `pm2 reload`.
  5. Check `/api/health`.

  Rollback is moving the symlink back. Migrations are additive, so the old
  release still runs on the new schema.
- **Monitoring:**
  - Sentry in both `api` and `web`.
  - An uptime check on `/api/health`.
  - Log rotation for the pino output.
  - An alert when a backup has not finished.

CI (`.github/workflows/ci.yml`):

- Turborepo runs lint, type-check, unit tests, the integration tests in
  `packages/core`, the API e2e tests, and builds `api` and `web`.
- Keep the final step that migrates and seeds a *fresh* database. It proves the
  production setup path on every run.
- Drop `next typegen` once `apps/next` is gone.

**Done when:** a push to `main` can be deployed to the server with one command,
and rolled back with one command.

### Phase 7: Parity check and user testing on the server (3–5 days)

1. Restore a copy of the preprod database on the server.
2. Run `docs/DEMO-WALKTHROUGH.md` in full as owner, office staff and field
   staff.
3. Compare old and new on the same snapshot. They share the services, so these
   must match exactly:
   - dashboard cards for Day / Month / Year;
   - profit;
   - customer-wise outstanding;
   - the stock and field staff reports;
   - the godown page.
4. On `/godown`, check that no product is flagged with a cache that disagrees
   with the ledger.
5. Hand the system to the agency for a few days of real use on test data.

### Phase 8: Production go-live (1–2 days)

Production starts from the legacy data, not from the demo database:

1. `prisma migrate deploy`, then `prisma db seed`, using real `SEED_*`
   passwords. With `NODE_ENV=production` the seed refuses to run without them.
2. `legacy:export` (read-only) on the old system, then `legacy:import`. Do a dry
   run first, then `--apply`. The import goes through the services, so
   customers arrive with their ledger rows and the godown agrees with the
   ledger.
3. Resolve the `review` block if the import reports one.
4. Spot-check customer outstanding and cylinder holdings against the old system.
5. Point DNS at the server. Everyone signs in again; passwords are unchanged.
6. Keep the Vercel deployment read-only for two weeks as a fallback, then
   retire it.

### Phase 9: Clean-up (1 day)

- Delete `apps/next`, `next`, `next-auth`, `eslint-config-next`, `proxy.ts` and
  `next typegen` from CI.
- Rewrite `CLAUDE.md`, the anatomy section in particular: a route becomes a
  controller, and the client layout becomes `routes/` plus `module/`. Also
  rewrite `docs/modules/_platform.md` (auth, RBAC internals, deployment) and
  `docs/DEPLOYMENT.md`.

**Rough total: 7–11 weeks for one developer.** The screen port in phase 5 and
the API port in phase 3 are most of it.

---

## 4. Risks and how each is covered

| Risk | Cover |
|---|---|
| The auth rewrite opens a hole. It is the most security-sensitive change. | The phase 2 guard e2e suite, written *before* any module is ported. Permission requirements are copied verbatim from the route files. The comparison script checks forbidden responses as well as successful ones. |
| Business logic changes behaviour during the move | The logic is not rewritten; it is shared. The 20 integration suites, including the ledger-invariant assertions, run unchanged. |
| Prisma ends up in the browser bundle | The `packages/shared` rule, `import type` everywhere, and an ESLint import ban in `apps/web`. |
| Decorators break the Vitest run | `unplugin-swc` in `apps/api`'s Vitest config from day one. |
| A date is off by one on the client | Keep the `format(date, "yyyy-MM-dd")` rule. Add `date-fns-tz` for India dates. |
| A revoked permission lingers with several API processes | One instance at first; Redis cache or the accepted TTL if scaled. |
| Self-hosted database without working backups | A restore test before go-live, and an alert when a backup has not finished (phase 6). |
| Feature work splits across two apps | Logic changes go in `packages/core` only. New screens wait, or go into the SPA only. |

---

## 5. Dependency map

| Today | Becomes |
|---|---|
| `next` | `vite` + `@vitejs/plugin-react-swc` (web), `@nestjs/core` / `@nestjs/common` / `@nestjs/platform-express` (api) |
| App Router, `next/navigation`, `next/link` | `@tanstack/react-router` (+ `@tanstack/router-plugin`) |
| `next/server` route handlers | Nest controllers |
| `next-auth` | `@nestjs/passport`, `passport-local`, `passport-jwt`, `@nestjs/jwt` |
| `next/font/google` | `@fontsource-variable/inter` |
| `next/image` | `<img>` |
| `next-themes` | keep it, or a Zustand store |
| `eslint-config-next` | ESLint 9 flat config: `typescript-eslint`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh`, the TanStack plugins |
| `@tailwindcss/postcss` | `@tailwindcss/vite` |
| *(new)* | `zustand`, `date-fns-tz`, `nestjs-zod`, `@nestjs/config`, `@nestjs/throttler`, `helmet`, `nestjs-pino`, `@sentry/nestjs`, `@sentry/react`, `unplugin-swc`, `supertest`, `turbo` |
| Unchanged | `@prisma/*`, `prisma`, `pg`, `bcryptjs`, `zod`, `@tanstack/react-query`, `@tanstack/react-table`, `axios`, `react-hook-form`, `@hookform/resolvers`, `radix-ui`, shadcn, `class-variance-authority`, `clsx`, `tailwind-merge`, `tailwindcss`, `tw-animate-css`, `lucide-react`, `sonner`, `recharts`, `react-day-picker`, `date-fns`, `vitest` |
