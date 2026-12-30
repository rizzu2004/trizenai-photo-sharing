# Snaps

A full-stack photo-sharing platform for event teams:

- **Team members** upload event photos.
- The **Admin/Lead** selects the best ones and publishes a gallery.
- **Customers** view the published photos with a shareable link and PIN, without an account.

A live demo, demo accounts and a demo gallery (link + PIN) are available on request. Credentials are never committed to this repository.

## Technology stack

| Concern        | Choice                                                                  |
| -------------- | ----------------------------------------------------------------------- |
| Framework      | Next.js 16 (App Router), React 19, TypeScript (strict)                  |
| UI             | Tailwind CSS v4, shadcn/ui (Radix)                                      |
| Database       | PostgreSQL on Supabase, Prisma ORM 7 (`@prisma/adapter-pg`)             |
| Auth           | Better Auth: email/password, database sessions, scrypt password hashing |
| Validation     | Zod (shared by forms and server)                                        |
| Object storage | Supabase Storage or Cloudflare R2, private bucket, presigned URLs       |
| Tests          | Vitest (unit + integration against real Postgres), GitHub Actions CI    |
| Hosting / CI   | Vercel, GitHub Actions                                                  |

## Architecture

A modular monolith: one Next.js app serves the UI, the Server Actions and a small JSON API. Image bytes never pass through it.

```mermaid
flowchart LR
  B[Browser] -- pages, Server Actions, JSON API --> N[Next.js on Vercel<br/>UI + service layer]
  N -- Prisma over TLS --> P[(Supabase Postgres)]
  N -- presign PUT/GET, HEAD, range GET, DELETE --> R[(Cloudflare R2<br/>private bucket)]
  B -- direct upload / view<br/>with short-lived presigned URLs --> R
  C[Customer browser] -- link + PIN --> N
```

Every request follows the same path: **authenticate → validate (Zod) → authorize (service layer) → scoped query**. The proxy only redirects signed-out visitors; it is never the security boundary.

### Database design

```mermaid
erDiagram
  users ||--o{ users : "manages (team members)"
  users ||--o{ events : owns
  users ||--o{ event_members : "assigned to"
  events ||--o{ event_members : has
  events ||--o{ photos : contains
  users ||--o{ photos : uploaded
  events ||--o| galleries : "has one"
  galleries ||--o{ gallery_photos : selects
  photos ||--o{ gallery_photos : "selected in"
  users ||--o{ sessions : has
  users ||--o{ accounts : has
```

| Table                                                           | Purpose                                                                               | Key rules                                                                                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `users`, `accounts`, `sessions`, `verifications`, `rate_limits` | Better Auth (password hashes in `accounts`, database sessions)                        | `role` ADMIN/TEAM_MEMBER; CHECK: team members always have a managing admin                                                    |
| `events`                                                        | An admin's event                                                                      | `owner_id` → the admin                                                                                                        |
| `event_members`                                                 | Team member ↔ event assignment                                                        | composite primary key                                                                                                         |
| `photos`                                                        | Metadata only: event, uploader, filename, storage key, type, size, status, timestamps | `status` PENDING/UPLOADED/FAILED; unique storage key; size > 0                                                                |
| `galleries`                                                     | One per event: share slug, title, PIN hash, PIN version, status                       | unique slug; CHECK: published ⇒ PIN and publish time                                                                          |
| `gallery_photos`                                                | Selected photos                                                                       | composite foreign keys (`gallery_id`, `event_id`) and (`photo_id`, `event_id`): a photo from another event cannot be selected |
| `access_rate_limits`                                            | App rate-limit counters                                                               | indexed by reset time for pruning                                                                                             |

Row-level security is enabled on every table, and Supabase's Data API roles hold no privileges on them.

### Code layout

```
src/
  app/                 Routes and UI. (auth) = login/register, (app) = signed-in area,
                       gallery/[slug] = public customer gallery (link + PIN)
  proxy.ts             Optimistic redirect for signed-out visitors (not a security boundary)
  env.ts               Zod-validated server environment (fails fast)
  server/
    auth/              Better Auth config + session helpers (requireUser / requireAdmin)
    authz/policies.ts  Authorization rules (event-level access)
    services/          Domain logic (events, team, uploads, photos, storage quota,
                       gallery management, customer gallery access); every query is
                       scoped to what the actor may see
    gallery-access/    PIN hashing, signed customer access tokens, access cookie
    rate-limit.ts      Postgres-backed fixed-window rate limiter
    secrets.ts         Purpose-specific keys derived from the master secret (HKDF)
    storage/           StorageClient interface, R2 implementation, in-memory fake for tests
    db.ts              Prisma client
    errors.ts          Typed errors mapped to HTTP status / action results
  lib/validation/      Zod schemas shared by client and server
prisma/
  schema.prisma        Data model (snake_case tables)
  migrations/          SQL migrations, incl. CHECK constraints, row-level security and grants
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
- **Galleries** are managed by the event's admin only. Selecting photos, setting the PIN and publishing return **403** to team members (enforced in the service layer, not just hidden buttons) and **404** to everyone else.
- **Database-level integrity:**
  - A gallery can only contain photos from its own event (composite foreign keys).
  - A published gallery must have a PIN (CHECK constraint).
  - Row-level security is enabled on every table, and Supabase's Data API roles (`anon`, `authenticated`) hold no privileges on the app's tables, so the Data API exposes nothing.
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

**Storage drivers.** `StorageClient` has five methods
(`presignPut`, `presignGet`, `head`, `readRange`, `delete`) and `getStorage()`
is the only place a backend is chosen:

- **`local`** (the default) keeps files under `.storage/` and signs URLs back
  into the app (`/api/local-storage/<key>`) with an HMAC over the key, content
  type, length and expiry. The PUT endpoint accepts only the exact signed type
  and byte count, so the verification above behaves identically to R2, and
  nothing is served without a valid, unexpired signature.
- **`supabase`** uses the project's S3 endpoint with path-style signed URLs.
  Set the five `SUPABASE_*` values from the Storage dashboard on the server.
- **`r2`** uses Cloudflare R2's presigned URLs. It is never implicit: it must be
  named in `STORAGE_DRIVER`, so a development machine, a test run or a demo
  cannot contact a bucket by accident.

Photos are displayed through presigned GET URLs that expire after 1 hour. Storage keys are always built by the server as `events/<eventId>/photos/<photoId>`, never from filenames. Storage credentials never leave the server. Like any presigned URL, the links contain the object key (so the event and photo ids) and the access key **id**, but never the secret; without a valid signature, storage refuses the object.

**Storage safeguards.** R2's free allowance is larger than this on purpose; these are hard internal limits, enforced server-side:

| Limit                                          | Value                                   |
| ---------------------------------------------- | --------------------------------------- |
| Total storage reserved by the whole deployment | 900 MB on Supabase, 5 GB otherwise      |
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

### Galleries and customer access

**Publishing (admin).**

1. On the event's **Photos** tab, select photos (one by one, or all at once). Only the event's successfully uploaded photos can be selected. The page shows _Total uploaded | Selected for the gallery_.
2. On the **Gallery** tab, set a 6-digit PIN (generated, or chosen; repeated or sequential digits are refused). The PIN is shown **once**: only a salted scrypt hash is stored, so it can be replaced but never read back.
3. Publish. This needs a PIN and at least one selected photo. The share link is `/gallery/<slug>`, where the slug is 128 random bits. The link alone is not enough: customers also need the PIN.

Selection changes on a published gallery are visible to customers immediately. Unpublishing hides the gallery at once.

**Customer access (no account).**

- Opening the link shows a PIN form. Unknown, mistyped and unpublished links all show the same "not available" page, so a link never reveals whether a gallery exists.
- A correct PIN sets an **httpOnly, SameSite=Lax cookie scoped to that gallery's path** (`Secure` and `__Secure-` prefixed over https). It holds a signed token, `v1.<claims>.<HMAC-SHA256>`, with the gallery id, the gallery's PIN version and a 12-hour expiry.
- **Every request re-checks** that the gallery exists and is published, that the token's signature and expiry are valid, and that it was issued for this gallery and its _current_ PIN version. Changing the PIN bumps the version, which signs every customer out.
- Unpublishing denies access immediately. Republishing with the same PIN lets unexpired sessions back in; change the PIN to revoke them.
- The page lists only photos selected for that gallery **and** successfully uploaded, and presigns their URLs only after the checks above. The customer never sends a photo id or storage key, so a gallery session cannot be used to reach any other object.
- Customer pages send `X-Robots-Tag: noindex` and `Referrer-Policy: no-referrer`, and their title never names the event.

The token signing key is derived from `BETTER_AUTH_SECRET` with HKDF, under a purpose label of its own, so no extra secret has to be configured. Rotating `BETTER_AUTH_SECRET` therefore also signs customers out.

### Rate limits

Counters for the app's own limits live in Postgres (`access_rate_limits`), so they hold across serverless instances. Each hit is recorded by a single conditional `UPDATE … RETURNING`, so concurrent requests can never slip under a limit together.

| Limit                            | Value                     | Key                                   |
| -------------------------------- | ------------------------- | ------------------------------------- |
| PIN attempts                     | 5 per 15 minutes          | gallery + client address              |
| Failed PIN attempts, all clients | 100 per hour              | gallery (caps distributed guessing)   |
| Upload signing requests          | 20 per minute             | user                                  |
| Upload completion requests       | 40 per minute             | user                                  |
| PIN changes                      | 10 per 10 minutes         | admin (PIN hashing is expensive)      |
| New team-member accounts         | 30 per hour               | admin (password hashing is expensive) |
| Sign-in / sign-up (Better Auth)  | 5 per minute (production) | client address                        |

- A PIN attempt reserves its slot **before** the PIN is checked, and a correct PIN hands the gallery-wide slot back, so only failures count against the gallery.
- Client addresses come from Vercel's `x-forwarded-for` (a single, platform-set value; chains are not trusted). IPv6 clients are grouped by /64, and addresses are stored only as HMAC fingerprints. Where no trusted address exists (e.g. local development), clients share one bucket.
- Refused requests get **429** with `Retry-After`.

### Security headers

Every response carries a Content-Security-Policy (scripts, styles and fonts only from the app; images and upload requests also to `https://*.r2.cloudflarestorage.com`; no plugins, framing, foreign form targets or base URLs), plus `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, `Strict-Transport-Security` and `Permissions-Policy`.

- Next.js inlines its bootstrap scripts, so the CSP allows `'unsafe-inline'` scripts; nonces would force every page to render per request.
- R2 is allowed by wildcard so the storage account id is not published in every response header.

## Local setup

Runs entirely on one machine: a local PostgreSQL server and photos on disk. No
cloud account, and no internet connection once the dependencies are installed.

**Prerequisites:** Node.js 22 and PostgreSQL 17 (`winget install -e --id
PostgreSQL.PostgreSQL.17`, or any existing server).

```bash
createdb -U postgres snaps        # any empty database will do
npm install                       # also generates the Prisma client
cp .env.example .env.local        # then fill in the values (see below)
npm run db:migrate:deploy         # create the schema
npm run db:seed                   # demo accounts, event, photos and gallery
npm run dev                       # http://localhost:3000
```

The three database URLs point at that server, for example
`postgresql://postgres:PASSWORD@localhost:5432/snaps` (the test URL needs
`?schema=test` appended). Nothing else is required: storage defaults to the
local filesystem, so `STORAGE_DRIVER` and the `R2_*` variables can stay empty.

`npm run db:seed` prints the demo credentials, the gallery link and its PIN. It
is idempotent, only ever touches its own demo workspace, and takes `--reset`
for a clean slate. Drop your own images into `demo-photos/` to use them instead
of the generated samples.

> `npm run dev` is the simplest way to run the demo. `npm run build && npm start`
> works too and stores photos in the same place.

### Environment variables

| Variable               | Used by           | Description                                                            |
| ---------------------- | ----------------- | ---------------------------------------------------------------------- |
| `DATABASE_URL`         | App runtime       | Supabase **transaction pooler** URL (port 6543)                        |
| `DATABASE_CA_CERT`     | App runtime       | Optional (recommended in production): Supabase CA certificate (PEM)    |
| `DIRECT_URL`           | Prisma CLI        | Supabase **session pooler** URL (port 5432), used for migrations       |
| `DATABASE_URL_TEST`    | Integration tests | Dev database URL with `?schema=test` (the suite truncates this schema) |
| `BETTER_AUTH_SECRET`   | App runtime       | ≥ 32 random characters                                                 |
| `BETTER_AUTH_URL`      | App runtime       | Public base URL, e.g. `http://localhost:3000`                          |
| `STORAGE_DRIVER`       | App runtime       | `local` (default) or `r2`; set `r2` in production                      |
| `LOCAL_STORAGE_DIR`    | App runtime       | Where the local driver keeps files (default `.storage`, gitignored)    |
| `R2_ACCOUNT_ID`        | App runtime       | Cloudflare account id (the S3 endpoint is derived from it)             |
| `R2_ACCESS_KEY_ID`     | App runtime       | R2 API token access key id (bucket-scoped, Object Read & Write)        |
| `R2_SECRET_ACCESS_KEY` | App runtime       | R2 API token secret                                                    |
| `R2_BUCKET`            | App runtime       | Name of the private bucket                                             |

The four `R2_*` variables are required only when `STORAGE_DRIVER` is `r2`, so a
local checkout needs no cloud credentials at all.

Secrets live only in `.env.local` (gitignored) or the hosting provider's settings. Only `.env.example` is committed. Tests and CI use fake storage values and never need real R2 credentials.

**Database TLS.**

- Connections to any non-local database are always TLS-encrypted.
- Supabase signs its server certificates with its own CA. When `DATABASE_CA_CERT` holds that CA (Supabase → Project Settings → Database → SSL Configuration), the server's identity is verified as well.
- Local databases (e.g. the CI service container) connect without TLS.
- An explicit `sslmode` in the URL overrides all of this.

## Scripts

| Command                                 | Purpose                                                           |
| --------------------------------------- | ----------------------------------------------------------------- |
| `npm run dev`                           | Start the dev server                                              |
| `npm run typecheck`                     | Generate route types and run `tsc`                                |
| `npm run lint` / `npm run format:check` | ESLint / Prettier                                                 |
| `npm run test:unit`                     | Unit tests (no database)                                          |
| `npm run test:integration`              | Integration tests against `DATABASE_URL_TEST`                     |
| `npm run build`                         | Production build                                                  |
| `npm run db:migrate:deploy`             | Apply pending migrations to the database in `DIRECT_URL`          |
| `npm run db:seed`                       | Create or refresh the demo workspace (`-- --reset` to rebuild it) |
| `npm run db:migrate:status`             | Show migration status                                             |

## Testing

- **Unit tests** cover:
  - authorization rules;
  - validation schemas;
  - env parsing;
  - error mapping;
  - redirect safety;
  - the proxy matcher.
- **Unit tests** also cover PIN hashing (salt, constant-time verify, tampered hashes), access tokens (tampering, expiry, wrong key, invalid claims), key derivation, client-address parsing, gallery schemas and the security headers.
- **Integration tests** run against a real Postgres, with object storage replaced by an in-memory fake, so no test creates real objects. They exercise:
  - Better Auth over its HTTP handler (sign-up, injected-role attempts, sign-in, sign-out, sessions);
  - event-level access across two isolated workspaces, and the database integrity rules;
  - event and team management authorization, and assignments;
  - the upload lifecycle: signing limits, the 5 GB budget including concurrent batches, spoofed or missing files, and cleanup failures;
  - photo visibility and deletion rules;
  - gallery management: lazy creation, selection limited to the event's uploaded photos, PIN set and reset, publish preconditions, and 403/404 for team members and other workspaces;
  - customer access: incorrect and correct PINs, unpublished and unknown galleries, tampered, expired and cross-gallery tokens, PIN-reset invalidation, selected-versus-unselected photos, and pagination;
  - rate limiting: exact counting under concurrency, window restarts, PIN lockouts (per client, per gallery, parallel guesses) and upload API floods;
  - the Route Handlers and Server Actions themselves: auth, same-origin checks, error mapping, the access cookie's attributes and 429 responses.

The integration harness applies the real migrations to the `test` schema. It **refuses to run** unless `DATABASE_URL_TEST` targets `?schema=test`.

CI (GitHub Actions) runs on every push and pull request:

- typecheck, lint and formatting;
- unit tests;
- integration tests, against a disposable Postgres service container;
- a **schema drift check**: the migrated database must match `schema.prisma` exactly;
- the production build.

## Deployment

Hosting uses Vercel and Supabase PostgreSQL. For the private demo, enable the
S3 protocol in Supabase Storage, create a private bucket, and select
`STORAGE_DRIVER=supabase`. Configure `SUPABASE_PROJECT_REF`, `SUPABASE_REGION`,
`SUPABASE_BUCKET`, `SUPABASE_ACCESS_KEY_ID` and `SUPABASE_SECRET_ACCESS_KEY`.
Use the Storage S3 keys. Keep the secret on the server.

Set `BASIC_AUTH_USERNAME` and `BASIC_AUTH_PASSWORD` on Vercel. The browser
prompts for these before all routes, including client galleries and APIs.
Missing credentials on Vercel return HTTP 503. Local development skips this
prompt when both variables are unset. Staff sign-in and gallery PINs still apply.

`vercel.json` pins functions to Tokyo (`hnd1`), next to the Supabase project (`ap-northeast-1`). Change both together if you use another region.

1. **Database.** Apply the migrations explicitly (the Vercel build never touches the schema):

   ```bash
   # with DIRECT_URL set to the production session-pooler URL
   npm run db:migrate:deploy
   ```

2. **Vercel project.** Import the GitHub repository (framework: Next.js; build settings: defaults). Set these environment variables for **Production**:

   | Variable                                                                 | Value                                                                                                     |
   | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
   | `DATABASE_URL`                                                           | Supabase transaction pooler URL (port 6543)                                                               |
   | `DATABASE_CA_CERT`                                                       | Optional (recommended): Supabase CA certificate (PEM)                                                     |
   | `BETTER_AUTH_SECRET`                                                     | A new random value, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` |
   | `BETTER_AUTH_URL`                                                        | The production URL, e.g. `https://your-app.vercel.app` (no trailing slash)                                |
   | `STORAGE_DRIVER`                                                         | `supabase` as above, or `r2` with the following Cloudflare credentials                                    |
   | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Bucket-scoped R2 token (Object Read & Write)                                                              |

   `DIRECT_URL` and `DATABASE_URL_TEST` are not needed on Vercel.

3. **For R2 only**, add the production origin (e.g. `https://your-app.vercel.app`) to the bucket's CORS rule, with `PUT` and `content-type`.
4. **Deploy**, then open the production URL. Use that exact URL: auth and same-origin checks only accept `BETTER_AUTH_URL`, so Vercel's per-deployment preview URLs cannot sign in.

## Demo walkthrough

1. Register an admin, create an event, and create a team member on **Team**; assign them on the event's **Team** tab.
2. Sign in as the team member (another browser), open the event and upload a few photos.
3. As the admin, open **Photos**, select some, then on **Gallery** generate a PIN (copy it: it is shown once) and publish. Copy the share link.
4. Open the link in a private window: a wrong PIN is rejected, the right PIN shows exactly the selected photos. Unpublishing hides the gallery immediately; resetting the PIN signs customers out.

## Known limitations

- One gallery per event. The PIN cannot be shown again after it is set (set a new one instead).
- Photos are shown as the uploaded originals (no thumbnails); JPEG, PNG and WebP only (no HEIC).
- A presigned image URL keeps working for up to 1 hour if someone forwards it; it contains the object key and access key id, never the secret.
- Unfinished (pending) uploads are hidden and counted against the budget, but not purged automatically.
- Anyone can make a gallery's PIN form refuse attempts for up to an hour by spending its failure budget (a deliberate trade-off against guessing); customers already signed in are unaffected.
- A 6-digit PIN protects against online guessing (rate limits); its hash would not resist offline guessing if the database itself leaked.
- The CSP allows inline scripts (Next.js bootstrap); nonces would force per-request rendering of every page.
- Client addresses for rate limits come from Vercel's `x-forwarded-for`; other hosts need their trusted proxy configured.
- No email flows (invitations, password reset); the admin shares team members' initial passwords.
- Supabase free projects pause after a week of inactivity: resume the project before an evaluation.
- Playwright browser tests are not included; the flows are covered by integration tests and a scripted end-to-end run against the production build.
