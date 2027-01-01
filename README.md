# Gibe API

Backend for the Gibe e-commerce storefront and admin: one NestJS 12 monolith (ESM, TypeScript strict) on the Node HTTP adapter, PostgreSQL 16 through Drizzle, Redis 7, and MinIO.

The specs are in [`../docs/`](../docs/README.md). The build plan is in [`../docs/backend-plan/`](../docs/backend-plan/README.md).

## Requirements

- Node.js 24 (`.nvmrc`)
- pnpm 12 (`packageManager` in `package.json`)
- Docker with Compose

## Getting started

```bash
cp .env.example .env          # dev defaults that match docker-compose.yml
docker compose up -d          # Postgres, Redis, MinIO (+ one-shot bucket setup)
pnpm install
pnpm db:migrate               # create the 102 tables
SEED_SUPER_ADMIN_EMAIL=you@example.com SEED_SUPER_ADMIN_PASSWORD='your own, 12+ chars' pnpm db:seed
pnpm start:dev                # http://localhost:4000
curl localhost:4000/health/ready
```

The API validates `.env` at startup and exits with a list of problems if anything is missing or invalid.

| URL | What |
| --- | --- |
| `GET /health/live` | Liveness. The process answers and no dependency is touched. |
| `GET /health/ready` | Readiness: Postgres, Redis and both MinIO buckets. `503` with per-dependency status otherwise. |
| `POST /auth/register`, `/auth/login`, `/auth/google`, `/auth/logout`, `GET /auth/me` | Customer auth. Session in the `gibe_customer_session` cookie (HttpOnly, 14 days sliding). |
| `POST /admin/auth/login`, `/admin/auth/logout`, `GET /admin/auth/me`, `/admin/auth/permissions` | Staff auth. `gibe_staff_session` cookie (12 h sliding, 24 h maximum). |
| `/docs` | API documentation by section, with test accounts. Files for Postman: `/docs/all.json`, `/docs/shop.json`, `/docs/payments.json`, `/docs/admin.json`. In production only with `SWAGGER_PASSWORD`. |
| `http://localhost:9001` | MinIO console (user `gibe`, password `gibe-minio-secret`) |

### Local services

| Service | Image | Port (127.0.0.1) |
| --- | --- | --- |
| Postgres | `postgres:16` | 5432 |
| Redis | `redis:7` (AOF on) | 6379 |
| MinIO | `pgsty/minio` (pinned) | 9000 API, 9001 console |
| Road distances | `osrm-backend` (pinned) | 5000 |

`minio-init` creates `gibe-public` (anonymous read: product, brand and ad images) and `gibe-private` (signed URLs only: receipts, exports), then exits.

The official `minio/minio` image was withdrawn in 2025. `pgsty/minio` is a community-maintained build of the same server. The API uses only the S3 protocol, so any S3-compatible store works by changing the `MINIO_*` variables.

`docker compose down` stops the services and keeps the data. `docker compose down -v` also deletes it.

## Scripts

| Script | What it does |
| --- | --- |
| `pnpm start:dev` | Watch mode with the SWC builder and type checking |
| `pnpm build` | Compile to `dist/` |
| `pnpm start:prod` | Run the compiled app (`dist/main.js`) |
| `pnpm typecheck` | `tsc --noEmit` over the whole project |
| `pnpm lint` | oxlint with type-aware rules |
| `pnpm format` | Prettier on `src/` |
| `pnpm db:generate` | Generate a SQL migration from the Drizzle schema. Review it before applying |
| `pnpm db:migrate` | Apply pending migrations (drizzle-kit) |
| `pnpm db:migrate:prod` | Apply migrations from the compiled runner (no drizzle-kit needed) |
| `pnpm db:seed` | Seed roles, the first Super Admin, reference data, and the catalog mock |
| `pnpm places:load` | Load the places customers can choose. Safe to run again |
| `pnpm places:load:prod` | The same, from the compiled app |
| `pnpm db:studio` | Drizzle Studio |

## Database

The schema follows [`../docs/db/`](../docs/db/README.md): 109 tables and 41 enums in `src/database/schema/`, one file per docs chapter. Generated SQL lives in `drizzle/` and is committed.

To change the schema, edit `src/database/schema/*.schema.ts`, run `pnpm db:generate`, read the new `drizzle/*/migration.sql`, then `pnpm db:migrate`. Never use `drizzle-kit push`.

`pnpm db:seed` is safe to run again. It only adds what is missing:

- permission codes and the four roles (`src/database/seed/permissions.data.ts`). Super Admin always gets every permission.
- the eight categories with Amharic and Afaan Oromoo names, the collection point, the store settings row, and this year's order-number sequence (first order `GIBE-{year}-1001`)
- the first Super Admin, only when `SEED_SUPER_ADMIN_EMAIL` and `SEED_SUPER_ADMIN_PASSWORD` are set. An existing account with that email is never changed. Pass the password on the command line as above, or remove it from `.env` after the run.
- the catalog mock used by admin Products: 11 brands, shared attributes and options, category attribute binds, media rows, and 19 products with images, specs, accessories, price history, and opening stock. Rows whose slug or SKU already exist are left unchanged.

Constraints the API can rely on (the database refuses violations):

- `orders.total_etb = subtotal + delivery fee − discount`, and `order_items.line_total_etb = unit price × quantity`
- one `success` payment per order, one open refund per order, one current shipment per order
- every cart, wishlist entry, compare list and recently-viewed row has exactly one owner (customer or guest)
- customer and staff emails are stored lowercase; discount codes uppercase
- `store_settings` has at most one row
- webhook de-duplication counts only deliveries with a valid signature, so a forged request cannot block a real one

## Places and distances

1. `docker compose up -d osrm`. The first start prepares the roads: about a minute and 750 MB of memory. After that it uses 200 to 350 MB.
2. `pnpm places:load` (after `pnpm db:migrate`).
3. The worker measures every place within a few minutes. Admin → Delivery shows how far it is.

`OSRM_URL` in `.env` points to the calculator. Customers never wait for it: distances are saved, and searches read the saved ones. When it is down, only new places and a new starting point wait.

The map files are in `data/maps/`. [tools/maps/README.md](tools/maps/README.md) says how to renew them.

## Driver links and SMS

All set in `.env`. Restart the API and the worker after a change.

| Variable | Meaning |
| --- | --- |
| `DRIVER_LINK_URL` | Public address in the SMS a driver gets, such as `https://gibe.et`. It must open the storefront, which serves `/d/<code>`. Empty: `STOREFRONT_ORIGIN` |
| `DRIVER_REQUEST_KEEP_DAYS` | Requests that led to nothing are deleted after this many days |
| `SMS_MODE` | `test` saves messages, `live` sends them, to customers too |
| `SMS_API_KEY`, `SMS_SENDER_ID` | From AfroMessage |

With `SMS_MODE=live` the API refuses to start without a key, or while driver links point to `localhost`. Send one message to your own phone first: the AfroMessage calls have not been tried with a real account.

## Dependency policy

Every version is pinned exactly (`saveExact: true` in `pnpm-workspace.yaml`). `drizzle-orm` and `drizzle-kit` stay on `1.0.0-rc.6` until 1.0.0 ships, and get upgraded on a branch. Only `@swc/core` and `esbuild` may run install scripts.
