# TrizenAI Photos

A full-stack photo-sharing platform for event teams:

- **Team members** upload event photos.
- The **Admin/Lead** selects the best ones and publishes a gallery.
- **Customers** view the published photos with a shareable link and PIN, without an account.

> **Status:** Checkpoint 2 of 4: events, team management and photo uploads to private storage.
> Galleries, the customer view and the full documentation follow in later checkpoints.

## Technology stack

| Concern        | Choice                                                                       |
| -------------- | ---------------------------------------------------------------------------- |
| Framework      | Next.js 16 (App Router), React 19, TypeScript (strict)                       |
| UI             | Tailwind CSS v4, shadcn/ui (Radix)                                           |
| Database       | PostgreSQL on Supabase, Prisma ORM 7 (`@prisma/adapter-pg`)                  |
| Auth           | Better Auth: email/password, database sessions, scrypt password hashing      |
| Validation     | Zod (shared by forms and server)                                             |
| Object storage | Cloudflare R2 (S3 API), private bucket, presigned URLs                       |
| Tests          | Vitest (unit + integration against real Postgres), Playwright (Checkpoint 4) |
| Hosting / CI   | Vercel, GitHub Actions                                                       |

## Architecture (so far)

This is a modular monolith inside one Next.js app:

```
src/
  app/                 Routes and UI. (auth) = login/register, (app) = signed-in area
  proxy.ts             Optimistic redirect for signed-out visitors (not a security boundary)
  env.ts               Zod-validated server environment (fails fast)
  server/
    auth/              Better Auth config + session helpers (requireUser / requireAdmin)
    authz/policies.ts  Authorization rules (event-level access)
    services/          Domain logic (events, team, uploads, photos, storage quota);
                       every query is scoped to what the actor may see
    storage/           StorageClient interface, R2 implementation, in-memory fake for tests
    db.ts              Prisma client
    errors.ts          Typed errors mapped to HTTP status / action results
  lib/validation/      Zod schemas shared by client and server
prisma/
  schema.prisma        Data model (snake_case tables)
  migrations/          SQL migrations, incl. CHECK constraints + row-level security
tests/
  unit/                Pure logic, no database
  integration/         Real Postgres in an isolated `test` schema
```

### Authorization model

- **Isolated admin workspaces.** Public sign-up always creates an `ADMIN`. The role can never be set by the client: the fields are `input: false` and a database hook forces it.
- **Team members** are created by an admin and belong to that admin only. A database CHECK constraint keeps `role` and `managed_by_id` consistent.
- **Event access** is resolved server-side:
  - `OWNER`: the admin who owns the event.
  - `MEMBER`: an assigned team member.
  - Anyone else gets **404**, so the event's existence is not revealed.
  - Owner-only actions return **403** to members.
- **Database-level integrity:**
  - A gallery can only contain photos from its own event (composite foreign keys).
  - A published gallery must have a PIN (CHECK constraint).
  - Row-level security is enabled on every table, so Supabase's Data API exposes nothing.
- **Photos:**
  - Event owners see and can delete every photo in their events.
  - Team members see only their own uploads. They can delete those while a photo is not selected for a gallery.
  - Other people's photos are reported as not found.

### Photo uploads and storage

Image bytes never touch the database or the app server. Uploads go straight from the browser to a **private** R2 bucket:

1. **Sign.** `POST /api/events/:eventId/uploads` with up to 50 files' names, types and sizes.
   - The server checks event access and validates each file: JPEG, PNG or WebP, 1 byte to 20 MB.
   - It reserves storage, creates `PENDING` photo rows, and returns one presigned PUT URL per file (valid 10 minutes).
   - Each URL signs the exact `Content-Type` and `Content-Length`, so R2 itself rejects any other type or size.
2. **Upload.** The browser PUTs each file to its URL, 4 at a time, with progress.
3. **Complete.** `POST /api/photos/complete`. Only the uploader's own pending photos can be completed. The server checks each stored object: it exists, the size matches, the type matches, and its magic bytes really are that image format.
   - Verified photos become `UPLOADED`.
   - Rejected ones have their object deleted and their reservation released.

Photos are displayed through presigned GET URLs that expire after 1 hour. Storage keys are always built by the server as `events/<eventId>/photos/<photoId>`, never from filenames. Storage credentials never leave the server; like any presigned URL, the links do contain the access key **id**, but never the secret.

**Storage safeguards.** R2's free allowance is larger than this on purpose; these are hard internal limits, enforced server-side:

| Limit                                          | Value                                   |
| ---------------------------------------------- | --------------------------------------- |
| Total storage reserved by the whole deployment | **5 GB** (5,000,000,000 bytes)          |
| Size per photo                                 | 20 MB (also enforced by R2's signature) |
| Photos per signing request                     | 50                                      |
| Photos per event                               | 2,000                                   |
| Unfinished uploads per user (last hour)        | 100                                     |

Every photo row reserves its declared size until the row is deleted, whatever its status.

- **Deletions** remove the object before the row, so a storage failure can never leave an uncounted object behind.
- **Concurrency:** the quota check and the reservation run in one transaction under a Postgres advisory lock, so parallel uploads cannot overshoot the budget together.

**Bucket setup.**

- Keep the bucket private: no public r2.dev URL and no custom domain.
- Use the bucket for this app only. The 5 GB budget counts the app's own uploads; objects added by other tools would not be counted.
- Use an API token scoped to the bucket with Object Read & Write.
- Browsers need one CORS rule to upload directly. In the Cloudflare dashboard, open R2 → your bucket → Settings → CORS policy:

```json
[
  {
    "AllowedOrigins": ["http://localhost:3000"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["content-type"],
    "MaxAgeSeconds": 3600
  }
]
```

Add the production origin when deploying. Displaying images needs no CORS rule.

## Local setup

**Prerequisites:** Node.js 22 and a Supabase project for development.

```bash
npm install                 # also generates the Prisma client
cp .env.example .env.local  # then fill in the values (see below)
npm run db:migrate:deploy   # apply migrations to the dev database
npm run dev                 # http://localhost:3000
```

### Environment variables

| Variable               | Used by           | Description                                                            |
| ---------------------- | ----------------- | ---------------------------------------------------------------------- |
| `DATABASE_URL`         | App runtime       | Supabase **transaction pooler** URL (port 6543)                        |
| `DATABASE_CA_CERT`     | App runtime       | Optional (recommended in production): Supabase CA certificate (PEM)    |
| `DIRECT_URL`           | Prisma CLI        | Supabase **session pooler** URL (port 5432), used for migrations       |
| `DATABASE_URL_TEST`    | Integration tests | Dev database URL with `?schema=test` (the suite truncates this schema) |
| `BETTER_AUTH_SECRET`   | App runtime       | ≥ 32 random characters                                                 |
| `BETTER_AUTH_URL`      | App runtime       | Public base URL, e.g. `http://localhost:3000`                          |
| `R2_ACCOUNT_ID`        | App runtime       | Cloudflare account id (the S3 endpoint is derived from it)             |
| `R2_ACCESS_KEY_ID`     | App runtime       | R2 API token access key id (bucket-scoped, Object Read & Write)        |
| `R2_SECRET_ACCESS_KEY` | App runtime       | R2 API token secret                                                    |
| `R2_BUCKET`            | App runtime       | Name of the private bucket                                             |

Secrets live only in `.env.local` (gitignored) or the hosting provider's settings. Only `.env.example` is committed. Tests and CI use fake storage values and never need real R2 credentials.

**Database TLS.**

- Connections to any non-local database are always TLS-encrypted.
- Supabase signs its server certificates with its own CA. When `DATABASE_CA_CERT` holds that CA (Supabase → Project Settings → Database → SSL Configuration), the server's identity is verified as well.
- Local databases (e.g. the CI service container) connect without TLS.
- An explicit `sslmode` in the URL overrides all of this.

## Scripts

| Command                                 | Purpose                                                  |
| --------------------------------------- | -------------------------------------------------------- |
| `npm run dev`                           | Start the dev server                                     |
| `npm run typecheck`                     | Generate route types and run `tsc`                       |
| `npm run lint` / `npm run format:check` | ESLint / Prettier                                        |
| `npm run test:unit`                     | Unit tests (no database)                                 |
| `npm run test:integration`              | Integration tests against `DATABASE_URL_TEST`            |
| `npm run build`                         | Production build                                         |
| `npm run db:migrate:deploy`             | Apply pending migrations to the database in `DIRECT_URL` |
| `npm run db:migrate:status`             | Show migration status                                    |

## Testing

- **Unit tests** cover:
  - authorization rules;
  - validation schemas;
  - env parsing;
  - error mapping;
  - redirect safety;
  - the proxy matcher.
- **Integration tests** run against a real Postgres, with object storage replaced by an in-memory fake, so no test creates real objects. They exercise:
  - Better Auth over its HTTP handler (sign-up, injected-role attempts, sign-in, sign-out, sessions);
  - event-level access across two isolated workspaces, and the database integrity rules;
  - event and team management authorization, and assignments;
  - the upload lifecycle: signing limits, the 5 GB budget including concurrent batches, spoofed or missing files, and cleanup failures;
  - photo visibility and deletion rules;
  - the Route Handlers and Server Actions themselves: auth, same-origin checks and error mapping.

The integration harness applies the real migrations to the `test` schema. It **refuses to run** unless `DATABASE_URL_TEST` targets `?schema=test`.

CI (GitHub Actions) runs on every push and pull request:

- typecheck, lint and formatting;
- unit tests;
- integration tests, against a disposable Postgres service container;
- a **schema drift check**: the migrated database must match `schema.prisma` exactly;
- the production build.

## Deployment

**Vercel** builds the app with `prisma generate` (on install) and `next build`. The build **never** touches the database schema.

**Production migrations are an explicit deployment step.** Run them deliberately, before promoting code that depends on the new schema:

```bash
# with DIRECT_URL set to the production session-pooler URL in your shell
npm run db:migrate:deploy
```

Full deployment documentation follows in Checkpoint 4.
