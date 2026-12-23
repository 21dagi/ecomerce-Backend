# Gibe API

Backend for the Gibe e-commerce storefront and admin: one NestJS 12 monolith (ESM, TypeScript strict) on the Node HTTP adapter, PostgreSQL 16 through Drizzle, Redis 7, and MinIO.

The specs are in [`../docs/`](../docs/README.md). The build plan is in [`../docs/backend-plan/`](../docs/backend-plan/README.md).

## Requirements

- Node.js 24 (`.nvmrc`)
- pnpm 12 (`packageManager` in `package.json`)
- Docker with Compose (for Postgres, Redis and MinIO)

## Getting started

```bash
pnpm install
pnpm start:dev        # http://localhost:4000
```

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
| `pnpm db:migrate` | Apply pending migrations |
| `pnpm db:migrate:prod` | Apply migrations from the compiled runner (no drizzle-kit needed) |
| `pnpm db:seed` | Seed roles, the first Super Admin, and reference data |
| `pnpm db:studio` | Drizzle Studio |

The `db:*` scripts work once the database layer is in place: Docker Compose, env config, the Drizzle schema and the seed.

## Dependency policy

Every version is pinned exactly (`saveExact: true` in `pnpm-workspace.yaml`). `drizzle-orm` and `drizzle-kit` stay on `1.0.0-rc.6` until 1.0.0 ships, and get upgraded on a branch. Only `@swc/core` and `esbuild` may run install scripts.
