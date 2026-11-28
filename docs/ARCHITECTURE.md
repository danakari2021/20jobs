# Implementation map

Phase A deliverable, kept current as phases land. It answers the seven questions from the brief
and records what is genuinely implemented versus what is still open.

---

## 1. Current technical capabilities and constraints

**Capabilities in this repository**

- Single-origin fullstack app: Vite dev server (port 3000) proxies `/api` to the API process, so
  session cookies are same-site and no CORS policy is needed.
- PostgreSQL 16 with versioned SQL migrations applied on boot (`server/db/migrations`).
- Server-side sessions (scrypt password hashes, SHA-256 hashed session tokens, HttpOnly +
  SameSite=Lax cookie, revocable rows in `user_sessions`).
- Integer money arithmetic in `BigInt` minor units shared by client and server (`shared/money.ts`).
- Tenant isolation enforced in the API: the tenant comes from the `x-tenant-id` header, is matched
  against an active `memberships` row, and every query is additionally scoped by `tenant_id`.
- Role-based permissions (`shared/permissions.ts`) checked per route; the UI hides what the role
  cannot do, but the API is the authority.
- Localization: four dictionaries, RTL document direction, `Intl` locale for dates/numbers,
  logical CSS properties throughout.
- Twenty industry templates driving navigation, dashboard metrics, product fields, payment
  methods, terminology and starter catalog.

**Constraints / dependencies**

- The dev environment expects `DATABASE_URL` and a running Postgres; the platform's compose file
  is environment-owned and lives outside this repository.
- Session/rate-limit state is in-process: a multi-instance deployment needs a shared store
  (Redis) for rate limits and would keep sessions in Postgres as they are today.
- Background jobs (report snapshots, reminders) are not implemented; there is no queue.
- File storage (product images, artwork proofs, condition photos) is not wired to any provider.

---

## 2. Proposed module architecture

```
shared/            pure domain used by both sides
  money.ts         BigInt minor units, rounding, allocation, FX conversion
  currency.ts      ISO metadata incl. per-currency minor units
  permissions.ts   roles → permissions matrix, payment method kinds
  locales.ts       locales, direction, country defaults
  industries.ts    20 templates (nav, metrics, fields, payments, terminology, starter items)

server/
  app.ts           express wiring, health, error middleware
  routes/          auth, tenants, catalog, inventory, sales, reports
  middleware/      attachAuth, requireAuth, resolveTenant, requirePermission
  services/        auth-adjacent helpers, tenants, catalog, inventory, ledger, sales, reports
  db/              pool, migration runner, SQL
  lib/             http errors/validation, password, session, audit, rate limit

src/
  state/           app context (session, tenant, role, locale, theme, toasts)
  api/             typed fetch client with tenant header + 401 handling
  i18n/            provider + en/fa/ckb/ar dictionaries
  components/      design system (ui.tsx), charts, app shell
  pages/           auth, onboarding, dashboard, pos, products, inventory, sales, reports, settings
```

Rule: routes validate and authorize, services own invariants, `shared/` owns arithmetic and
configuration. No pricing, tax, stock or ledger math happens in React.

---

## 3. Database entity relationships

```
users ──< user_sessions
users ──< memberships >── tenants ──< branches ──< warehouses
                                   ├──< categories ──< products ──< inventory_levels >── warehouses
                                   ├──< stock_movements (append-only) >── products
                                   ├──< sales ──< sale_lines >── products
                                   │        └──< sale_payments
                                   ├──< accounts ──< journal_lines >── journal_entries ──< (sale, sale_void)
                                   ├──< exchange_rates
                                   ├──< document_sequences (per branch, per doc type)
                                   └──< audit_events
```

Key invariants:

- Every tenant-owned row carries `tenant_id`; branch-scoped rows carry `branch_id`.
- `stock_movements` and `journal_entries` are append-only; voids post mirror entries.
- `sales` stores the FX rate used (`fx_rate_num` / `fx_rate_scale`), the sale-currency total and
  the accounting-currency total, so reports never re-convert history.
- `sale_lines` keep a price/cost/name snapshot, so later catalog edits cannot rewrite history.
- Journal balance is validated in the service before insert (`JOURNAL_UNBALANCED`), and the
  trial-balance endpoint asserts debit == credit.

---

## 4. Routes and navigation

API (all tenant routes require `x-tenant-id`):

| Method | Path | Permission |
| --- | --- | --- |
| POST | `/api/auth/register`, `/login`, `/logout` | public / session |
| GET/PATCH | `/api/auth/me` | session |
| PATCH | `/api/auth/onboarding-draft` | session |
| GET/POST | `/api/tenants` | session |
| GET/PATCH | `/api/tenants/current` | `settings:read` / `settings:write` |
| GET | `/api/tenants/current/branches`, `/rates` | member |
| GET/POST/PATCH | `/api/tenants/current/members` | `staff:manage` |
| GET/POST | `/api/tenants/current/rates` | member / `settings:write` |
| GET | `/api/tenants/current/audit` | `accounting:read` |
| GET/POST/PATCH/DELETE | `/api/products`, `/api/products/:id` | `products:read` / `products:write` |
| GET/POST | `/api/categories` | `products:read` / `products:write` |
| GET | `/api/inventory/levels`, `/movements` | `inventory:read` |
| POST | `/api/inventory/adjust` | `inventory:adjust` |
| GET/POST | `/api/sales`, `/api/sales/:id` | `sales:read` / `sales:create` |
| POST | `/api/sales/:id/void` | `sales:void` |
| GET | `/api/dashboard` | `dashboard:read` |
| GET | `/api/reports/sales`, `/reports/export`, `/reports/trial-balance` | `reports:read` / `accounting:read` |

UI routes: `/login`, `/onboarding`, `/` (dashboard), `/pos`, `/products`, `/inventory`, `/sales`,
`/reports`, `/settings`. Sidebar and bottom navigation are generated from the industry template
intersected with the caller's permissions.

---

## 5. Industry configuration strategy

A template is data, not a fork:

```ts
{
  key, names{en,fa,ckb,ar}, icon, accent, accent2,
  modules[],            // which of the implemented modules appear
  metrics[],            // which dashboard widgets render
  term,                 // products | services | menu | items | parts | medicines | garments | books
  productFields[],      // extra typed fields stored in products.attributes
  payments[],           // allowed payment kinds at the point of sale
  delivery, weightBased, barcode,
  starter[]             // optional editable starter catalog
}
```

Consequences:

- Switching templates changes presentation only. `products`, `sales`, `stock_movements` and
  journals are untouched, so no business data is destroyed.
- Product-specific fields (metal purity, IMEI, ISBN, OEM reference…) are validated per template
  and stored in a JSONB column rather than 20 tables.
- A template never shows a module that is not implemented, so no dead links appear.

---

## 6. Offline feasibility assessment

Not implemented yet, and deliberately not faked. What the current code does provide as a base:

- Deterministic server-side pricing: the API recomputes every line from the catalog and ignores
  client-supplied prices, so a replayed request cannot invent a price.
- Sales are idempotent: `sales.idempotency_key` is unique per tenant, so a retried submission
  (double click, flaky network, replayed offline request) returns the original sale instead of
  creating a second one. Other mutations still need the same treatment before an outbox is enabled.
- `document_sequences` guarantees gap-free invoice numbers, allocated inside the sale transaction.
- Immutable ledgers (`stock_movements`, `journal_entries`) give the conflict surface: inventory and
  money conflicts must be detected by version/quantity checks, never last-write-wins.

Planned shape (Phase E): versioned service worker + IndexedDB repository, outbox with operation
IDs and monotonic local sequence numbers, server version checks, conflict states surfaced in the
UI, and an explicit "offline-eligible" list (catalog lookup, cash sales drafts, stock counts)
versus server-only operations (card charging, central stock guarantees, FX updates).
Real-device testing on iOS Safari and Android Chrome is required before claiming support.

---

## 7. Implementation milestones

| Phase | Scope | Status |
| --- | --- | --- |
| A | Repository audit, architecture, design system, implementation map | **done** |
| B | Auth, tenancy, permissions, localization, currencies, onboarding, core entities | **done** |
| C | Products/services, inventory, POS, sales, pricing, payments, accounting | **done** |
| D | Customers & suppliers, cash register, expenses, receivables/payables, purchasing, profit | **done** for the Phase 4 scope (partial returns and period close remain) |
| E | Offline-first persistence, outbox, idempotency, conflict handling | not started |
| F | Industry-specific workflows (tables, appointments, repairs, recipes, IMEI…) | not started — templates and fields exist, workflows do not |
| G | Delivery, appointments, integrations, printing adapters | delivery flag only |
| H | Performance, accessibility, hardening | ongoing |
| I | Integration, device, negative and permission-isolation tests | integration + unit tests started |

### Explicitly not built yet

- Purchase orders (goods receipts exist), supplier invoices as separate documents.
- Partial sales returns / credit notes (a completed sale can only be voided as a whole).
- Customer groups, loyalty and store credit ledgers.
- Delivery zones, drivers, proof of delivery; appointment calendar; service tickets.
- 58/80 mm thermal printing, PDF rendering, barcode label generation.
- Serial/lot/expiry tracking tables (templates collect the fields; no ledger per serial yet).
- Offline mode, service worker, IndexedDB, sync conflicts.
- Super-admin platform console, subscriptions and feature entitlements.
- Advanced pricing (price lists, tiered quantities, contract prices, promotions).


---

## 8. Phase 4 — business operations

Implemented on top of the existing tenancy, ledger and money core. Everything below is real
persistence with server-side authorization; no screen fabricates numbers.

### Data model added (`002_operations.sql`)

```
customers, suppliers            party master data (credit limit on customers)
cash_sessions                   one open drawer per tenant+branch+register (partial unique index)
cash_movements                  signed drawer entries: sale, expense, customer/supplier payment, cash in/out
expenses                        category, currency + FX snapshot, method, optional drawer link
party_ledger                    signed sub-ledger per party: invoice (+) / payment (−), due date
purchase_receipts(_lines)       goods received, cost basis update, cash or payable
sales.customer_id               real customer on the sale (was a free-text name)
sales.idempotency_key           unique per tenant → retried submissions return the original sale
```

### Rules the services enforce

- **Cash drawer.** `postCashToSession` only records physical cash, and only when a register is open
  for that branch. Expected cash is always derived (`opening + Σ movements`), never typed in; the
  close difference posts a shortage to `5100` or an overage to `4000` so the drawer always balances
  against the ledger. Drawer amounts are tracked in the accounting currency.
- **Receivables / payables.** A sale that leaves a balance for a named customer writes a
  `party_ledger` invoice with a due date (`settings.creditDays`, default 30). Payments are
  `party_ledger` credit entries plus a journal entry (Dr cash/bank, Cr `1100` for customers;
  Dr `2000`, Cr cash/bank for suppliers). Overpayment is refused, and a credit limit of `0` means
  "no limit set".
- **Aging.** FIFO allocation of payments to the oldest due invoice, bucketed current / 1–30 /
  31–60 / 60+ from `due_date`. `pg` returns DATE columns as `Date` objects — normalise before
  diffing or every invoice lands in the 60+ bucket.
- **Purchasing.** Receiving stock posts the stock movement, updates the product cost basis to the
  received unit cost (so later COGS uses it), debits `1200`, and credits either the settlement
  account or `2000` with a supplier `party_ledger` invoice for the unpaid part.
- **Profit.** Read from the posted ledger for the period: `4000` (net sales), `5000` (COGS),
  `5100` (operating expenses), `2200` (tax). Historical profit never moves when prices change.
  Lines sold with `unit_cost_minor = 0` are counted and the UI labels profit as an estimate.

### API surface

```
GET  /api/cash/sessions[/current|/:id]        POST /api/cash/sessions/open
POST /api/cash/sessions/:id/close             POST /api/cash/sessions/:id/movements
GET  /api/expenses, /api/expenses/summary     POST /api/expenses
GET  /api/customers|/api/suppliers            POST/PATCH the same
GET  /api/parties/aging?type=customer|supplier
GET  /api/parties/:type/:id/ledger            POST /api/parties/payments
GET  /api/purchases                           POST /api/purchases
GET  /api/reports/profit
```

Permissions added: `cash:operate`, `expenses:read|write`, `finance:read|write`,
`purchases:read|write`, `customers:read|write`, `suppliers:read|write`. Cashiers get the drawer and
customer lookup; inventory managers get purchasing and suppliers; auditors stay read-only.

### Known limitations (reported, not hidden)

- A sale can only be voided in full; partial returns and credit notes are not implemented yet.
- The drawer is valued in the accounting currency; per-currency cash counting is not modelled.
- An expense paid "on credit" posts to `2000` but is not attached to a supplier ledger row.
- Purchase orders (pre-receipt approval) and supplier invoices are not modelled.
- Offline mode is still not implemented; the idempotency key is the first building block for it.
