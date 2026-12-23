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
pnpm start:dev                # http://localhost:4000
curl localhost:4000/health/ready
```

The API validates `.env` at startup and exits with a list of problems if anything is missing or invalid.

| URL | What |
| --- | --- |
| `GET /health/live` | Liveness. The process answers and no dependency is touched. |
| `GET /health/ready` | Readiness: Postgres, Redis and both MinIO buckets. `503` with per-dependency status otherwise. |
| `/docs` | OpenAPI UI (`/docs-json` for the document). Off in production unless `SWAGGER_ENABLED=true`. |
| `http://localhost:9001` | MinIO console (user `gibe`, password `gibe-minio-secret`) |

### Local services

| Service | Image | Port (127.0.0.1) |
| --- | --- | --- |
| Postgres | `postgres:16` | 5432 |
| Redis | `redis:7` (AOF on) | 6379 |
| MinIO | `pgsty/minio` (pinned) | 9000 API, 9001 console |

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
| `pnpm db:seed` | Seed roles, the first Super Admin, and reference data |
| `pnpm db:studio` | Drizzle Studio |

`db:seed` arrives with the schema. The tables are not defined yet.

## Dependency policy

Every version is pinned exactly (`saveExact: true` in `pnpm-workspace.yaml`). `drizzle-orm` and `drizzle-kit` stay on `1.0.0-rc.6` until 1.0.0 ships, and get upgraded on a branch. Only `@swc/core` and `esbuild` may run install scripts.
