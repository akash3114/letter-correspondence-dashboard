# Letters, Notices & Claims Dashboard

The application scaffold uses Next.js App Router, strict TypeScript, Tailwind
CSS, and shadcn/ui configuration. UI components are intentionally not added
until the app shell is implemented.

## Getting started

Use Node.js 24 LTS (24.11 or newer), npm, and a running Docker-compatible
Linux container engine. The application uses Prisma 7 with the PostgreSQL driver
adapter.

Copy `.env.example` to `.env`, then install dependencies and start PostgreSQL:

```powershell
Copy-Item .env.example .env
npm install
docker compose up -d --wait db
npm run db:deploy
npm run dev
```

In PowerShell environments that block `npm.ps1`, use `npm.cmd` instead of `npm`.
On other shells, use `cp .env.example .env` for the copy step.

Open [http://localhost:3000](http://localhost:3000) to view the app.

## Local database

Compose runs only PostgreSQL 16, bound to `127.0.0.1:5432`, with a health check
and a project-scoped named volume. Credentials in `.env.example` are for local
development only. Real `.env` files are ignored.

If port 5432 is occupied, change `POSTGRES_PORT` **and** the port in
`DATABASE_URL` in `.env`. Keep its username, password, and database synchronized
with the `POSTGRES_*` values; URL-encode special characters in credentials.
Prisma and Next.js run on the host and connect to this published port.
PostgreSQL initialization settings apply only when the volume is first created;
changing `.env` does not change credentials in an existing database.

```bash
docker compose ps
docker compose logs db
docker compose stop db
docker compose start db
```

`docker compose down` removes the service but retains its data volume. Do not
add `--volumes` unless you intend to permanently delete the local database.

### Prisma commands

`npm install` / `npm ci` generates the ignored client in `generated/prisma`.
Generation and schema validation do not require a live database or
`DATABASE_URL`; migration commands and application database access require it.
Prisma CLI reads `.env` via `prisma.config.ts`. Use `.env` rather than
Next.js-only `.env.local` for shared CLI/runtime configuration.

```bash
npm run db:validate
npm run db:generate
npm run db:deploy
npm run db:status
```

`db:deploy` applies committed migrations to an existing or fresh database.
There are no seed records, users, roles, or reference masters in this slice.
Prisma generation alone does not create tables.

After an agreed schema change, Developer A creates and reviews the migration:

```bash
npm run db:migrate -- --name describe_change
npm run db:generate
```

Commit `prisma/schema.prisma`, the generated migration SQL, and
`prisma/migrations/migration_lock.toml` together. Do not use `prisma db push`
instead of migrations on shared databases.

### Shared data contract for Developer B

`prisma/schema.prisma` implements every model in `PLAN.md` section 3. Import
the shared client only from server-side code running on Node.js:

```ts
import { db } from "@/lib/db";
import type { Matter, Prisma } from "@/generated/prisma/client";
```

The client is reused across development hot reloads and fails explicitly if
`DATABASE_URL` is missing. Never import `lib/db` into Client Components or use it
in the Edge runtime. Browser-safe generated enums and types are available from
`@/generated/prisma/browser`; database queries remain on the server.

- IDs are UUID strings. `Setting.value` and audit payloads use JSONB.
- Amounts are integer rupees (`bigint` in TypeScript / `BIGINT` in PostgreSQL).
  Preserve them as `bigint` during arithmetic; serialize to decimal strings for
  JSON, including amounts inside audit JSON. Do not coerce money to `number`.
  Initial/current claimed amounts must be supplied; approved/rejected/settled
  amounts default to zero. `statedAmount` is nullable.
- Instants use `timestamptz(3)` and JavaScript `Date`; display them in IST.
  `dueDate`, `ageingStartDate`, `letterDate`, and `receivedSentDate` are date-only:
  pass UTC-midnight dates and format as calendar dates without shifting zones.
  Project `lengthKm` is `Decimal(12,3)`, not a floating-point number.
- `priority` is nullable free text until a business vocabulary is agreed.
  Owner, HO handler, due date, closure timestamp, and the latest-correspondence
  pointer may be null. `createdBy` / `updatedBy` / `uploadedBy` are user UUID
  scalar fields; their relations are `creator` / `updater` / `uploader`.
- `StatusTransition.allowedRoles` is a many-to-many relation, not an array of
  unchecked IDs. Read it with `include: { allowedRoles: true }`; write using
  `allowedRoles: { connect: [{ id: roleId }] }` (or `set` when replacing).
  A status has at most one transition per `actionKey`.
- `UserScopeGrant` has an ID, typed `actions`, and nullable entity/project/type
  dimensions (null means all). `AuditEvent.userId` can be null for anonymous
  failures; audit `action` is free text to cover more than permission actions.
- Matter/project entity consistency, same-matter correspondence references,
  and ownership of `latestCorrespondenceId` are database-enforced. A
  `CorrespondenceReference` additionally requires `matterId` so its two
  composite foreign keys can enforce ownership. Create a matter first, add its
  correspondence, then set its latest pointer, in one transaction.
- Document correction links use `supersedesDocumentId`; each upload has a
  unique storage path. Business/history foreign keys restrict deletion rather
  than cascading away records. Deactivate referenced masters instead.
- Outstanding amount remains computed as `approvedAmount - settledAmount`.
  Workflow events store `fromStatusName` and `toStatusName` snapshots.

Authentication, authorization/scope filtering, numbering, optimistic-lock
checks/increments, initial-amount immutability, amount/date validation,
same-matter workflow-document/correction checks, reference chronology,
workflow execution, and storage/scan services are **not implemented** here.
History tables are defined but **not yet append-only**: restricted application
roles and grants belong to the later audit slice. PostgreSQL's local development
user is an owner, not a production application role. Seeds and all remaining
infrastructure are also deferred.

## Checks

```bash
npm run lint
npm run typecheck
npm run format:check
npm run db:validate
npm run build
```

Run `npm run format` to format the project.

Database contract tests use Node's test runner with `tsx`. Point
`TEST_DATABASE_URL` at a separate, empty PostgreSQL database, apply migrations to
that database, then run:

```powershell
$env:TEST_DATABASE_URL = "postgresql://letters:letters_local@127.0.0.1:5432/letters_test?schema=public"
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npm run db:deploy
npm run test:db
Remove-Item Env:DATABASE_URL, Env:TEST_DATABASE_URL
```

Create `letters_test` first (for example,
`docker compose exec db createdb -U letters letters_test` with the example
credentials). Tests reject a missing `TEST_DATABASE_URL`, roll back their
fixtures, and cover exact money/date round trips, relational metadata, history
links, uniqueness, restrictive deletion, and cross-matter/project integrity.
