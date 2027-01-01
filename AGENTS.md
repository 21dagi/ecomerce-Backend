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

## Infrastructure already in place (reuse it, don't re-create it)

| Need | Use |
| --- | --- |
| Config | `@Inject(ENV) env: Env` (`src/config/`). New variables go in `env.schema.ts` **and** `.env.example`. |
| Database | `@Inject(DB) db: Database` (`src/database/`). All 114 tables exist in `schema/*.schema.ts` (one file per `../docs/db/` chapter, listed in `schema/tables.ts`); relational queries use `schema/relations.ts`. Build tables with `table()` from `schema/_table.ts` (snake_case columns) and the helpers in `schema/_columns.ts` (`id`, `createdAt`, `updatedAt`, `money`). Transactions: `db.transaction(async (tx) => …)`, typed as `Transaction`. |
| Passwords | `hashPassword` / `argon2Options` (`src/common/crypto/password-hash.ts`), configured by `passwordHashEnvSchema`. |
| Staff permissions | Codes and seeded roles in `src/database/seed/permissions.data.ts`. Check codes, never role names. |
| Redis | `@Inject(REDIS) redis: Redis` (`src/redis/`) |
| Object storage | `@Inject(S3_CLIENT) s3: S3Client` (`src/storage/`) |
| Errors | `throw new AppError(ErrorCode.X, HttpStatus.Y, message, details?)` (`src/common/errors/`). The global filter answers `{ error: { code, message, details? }, requestId }`. |
| Validation | `@Body({ schema: ZodSchema })`. The global pipe returns `400 VALIDATION_FAILED` with `{ path, message }[]`. |
| Rate limits | Global `ThrottlerGuard` with Redis storage. Tighten per route with `@Throttle({ default: { limit, ttl } })`, opt out with `@SkipThrottle()`. |
| CSRF | Global `OriginCheckGuard` on POST/PUT/PATCH/DELETE (`/webhooks/*` exempt). |
| Cookies | `readCookie(req, name)` and `SESSION_COOKIE_NAMES` (`src/common/http/cookies.ts`) |
| API docs | `/docs`, built by `src/api-docs/`. Write a comment above every route handler (first line: what it does), run `pnpm docs:generate` after changing a route, and add a new controller to `sections.ts`. A body that is not obvious gets an example in `examples.ts`, a header goes in `ROUTE_HEADERS`. CI checks it. |
| Signing and hashing | `signValue`/`unsignValue`, `randomToken`, `sha256Hex`, `safeEqual` (`src/common/crypto/`) |
| Access control | Every route declares `@Public()`, `@CustomerAuth()` or `@StaffAuth('code', …)` (`src/modules/identity/access/`), or it gets `403 ACCESS_POLICY_MISSING`. Read the caller with `@CurrentCustomer()` / `@CurrentStaff()`. |
| Sessions | `SessionService` (create, load, destroy, `revokeAllForUser`) and `SessionCookie` (`src/modules/identity/session/`). Call `revokeAllForUser('staff', id)` when a staff account is disabled or its password changes, and `RolePermissionsService.invalidate()` after editing roles. |
| SMS | `SmsService` through an outbox event, never inline. Providers are in `src/modules/notifications/sms/`, chosen by `SMS_MODE`. |
| Logging | `new Logger(Context.name)` from `@nestjs/common`. It goes through pino, with the request id attached. |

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
