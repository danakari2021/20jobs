# 20jobs — multi-business ERP, POS & operations platform

One shared core for twenty industries, four languages (English, Persian, Kurdish Sorani, Arabic),
three currencies (USD, IQD, IRR), multi-branch, multi-warehouse, with double-entry accounting
behind every sale.

This repository currently contains **Phase A–C**: the architecture, tenancy, permissions,
localization, industry templates, catalog, inventory, point of sale, accounting and reporting.
See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the implementation map and the explicit
list of what is *not* built yet.

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| UI | React 19 + TypeScript + Vite | one dev server on port 3000, single origin |
| API | Express 5 + TypeScript (tsx) | server-enforced tenancy, pricing and accounting |
| Data | PostgreSQL 16 + `pg` + SQL migrations | bigint money, append-only ledgers |
| Auth | scrypt + server-side sessions (HttpOnly cookie) | no third-party dependency, revocable |
| Money | integer minor units in `BigInt` | no binary floating point in any financial path |

## Run it

```bash
npm install
npm run dev          # API on :4000 + Vite on :3000 (proxied /api)
```

Environment: `DATABASE_URL` (default `postgres://erp:erp@127.0.0.1:5432/erp`), `PORT`,
`SESSION_TTL_DAYS`, `AUTH_RATE_LIMIT`. Migrations run automatically on API start.

```bash
npm run db:migrate   # apply migrations only
npm run typecheck    # tsc --noEmit
npm test             # unit + integration (integration needs DATABASE_URL)
npm run build        # typecheck + production bundle
```

## First five minutes

1. Create an account.
2. Complete the twelve-step onboarding (language → region → currency → industry → branches →
   tax → payments → delivery → staff → review).
3. Add a product or keep the optional starter catalog.
4. Open **Point of sale**, add items, take payment (split tenders supported), complete the sale.
5. Watch the dashboard, inventory levels, sales list and trial balance update from real records.

## Structure

```
shared/        money, currency, permissions, locales, 20 industry templates
server/        express app, routes, services, SQL migrations, ledger
src/           react app: pages, components, i18n dictionaries, design system
tests/         money/domain unit tests + Postgres integration tests
docs/          architecture and implementation map
```

## Money rules

- Amounts are `bigint` **minor units**; quantities are thousandths.
- Division is explicit half-up rounding (`roundHalfUpDiv`), never implicit float division.
- Each currency keeps its ISO minor units (USD 2, IQD 3, IRR 2).
- A transaction stores its exchange-rate snapshot; historical amounts are never re-converted.
- Every finalized sale writes a balanced journal entry; corrections are compensating entries.
