# AGENTS.md

## Source of truth

The specs live in `../docs/`. Read them before changing behaviour:

- `../docs/backend-plan/`: stack, concurrency, folder layout, auth, events, Docker, build phases.
- `../docs/db/`: every table, column, constraint and index. Drizzle schema files follow it exactly.
- `../docs/product/04-business-rules.md`: the rules the server enforces.

Ignore `../ecomerce-Frontend/docs/`. It is an older copy with stale links.

## Stack

- NestJS 12 on `NodeAdapter` (`@nestjs/platform-node`), not Express. Listens on `0.0.0.0:4000`.
- TypeScript strict, **ESM**: relative imports end in `.js`, use `import.meta.dirname` instead of `__dirname`.
- SWC builder (`nest-cli.json`) with type checking on.
- Drizzle ORM and drizzle-kit pinned to **exactly** `1.0.0-rc.6`. Never use a caret on an RC. The Postgres driver is `drizzle-orm/postgres`.
- Validation: Zod 4 through Nest's `StandardSchemaValidationPipe` (`@Body({ schema })`, `@Param('id', { schema })`). No class-validator.
- pnpm only. `pnpm-workspace.yaml` sets `saveExact: true` and allows install scripts only for `@swc/core` and `esbuild`.

Nest has first-party packages for most infrastructure (throttler, terminus, swagger, bullmq, event-emitter, and others). Check those before adding a library. Index: https://docs.nestjs.com/llms.txt

## Layout rules (from `../docs/backend-plan/03-folder-structure.md`)

- One module per feature under `src/modules/<name>/`: `*.controller.ts`, `*.service.ts`, `*.repository.ts`, `dto/*.ts` (Zod), `*.listeners.ts`.
- Controllers map HTTP to one service call: no SQL, no hashing.
- Repositories own the Drizzle queries for one aggregate.
- `src/common/` is only for cross-cutting code. No `utils.ts` dumping grounds.
- Files are kebab-case; tables are snake_case.

## Non-negotiables

- Money is `numeric(12,2)`, handled as strings in TypeScript. Never floats.
- Never trust price, stock or discount amounts from the client.
- Checkout transactions never call Chapa, SMS or MinIO.
- Never log passwords, raw session tokens or cookies.
- Migrations: `pnpm db:generate`, review the SQL, then `pnpm db:migrate`. Never `drizzle-kit push`.
