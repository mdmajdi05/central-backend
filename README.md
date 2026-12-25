# Catalog Admin

A self-hosted catalog for turbine and aerospace parts, built with Next.js. One super-admin manages Products, Categories and Brands. Other applications read them over a token-protected, rate-limited, paginated REST API. It runs with Docker Compose on a Hostinger VPS.

This file is the **build specification**. An AI agent or developer should be able to build the whole application from it.

---

## 0. Instructions for the AI agent

- Build in the order given in [section 15](#15-build-plan). Finish and verify each phase before starting the next.
- **MUST** and **MUST NOT** are hard requirements.
- Do not add features listed under *Out of scope*.
- Pin exact dependency versions (`npm install -E`) and commit the lockfile.
- Check current docs before using a framework API. Do not rely on memory. If `node_modules/next/dist/docs/` exists, read it.
- Never commit secrets. Never log passwords, session IDs or API tokens.
- When something is ambiguous, choose the more secure and simpler option, and record it in `DECISIONS.md`.
- The Docker, Compose, Nginx, Next.js config and script files are provided with this spec. Use them. They have not been run against application code, so fix what fails and record it.
- A phase is done only when `typecheck`, `lint`, `test` and `build` all pass.

## 1. Scope

**In scope**
- Single super-admin login
- Bulk import of Products, Categories and Brands from JSON or Excel (`.xlsx`)
- One unified category format for all category sources
- List and edit screens for all three
- API token management (create, list, revoke)
- Read-only external API with pagination and per-token rate limiting
- Script to create the super-admin
- Converter for the legacy category files
- Docker Compose deployment with PostgreSQL on the same VPS

**Out of scope (v1)**
- More users or roles, sign-up, email password reset
- Writes through API tokens
- Hard delete (use `ARCHIVED` status)
- File uploads for images or datasheets (store paths or URLs only)
- Single-record create form (records enter through bulk import)
- Category parent/child trees (the source data uses `group` instead)
- Quotes, cart, orders, payments

## 2. Tech stack

| Area | Choice |
|---|---|
| Runtime | Node.js 24 LTS |
| Framework | Next.js 16 (App Router), **16.5.3 or newer patched release** |
| Language | TypeScript, `strict: true` |
| Database | PostgreSQL 17, on the same VPS |
| ORM | **Prisma 7** (`prisma`, `@prisma/client`, `@prisma/adapter-pg`, same version) |
| Validation | Zod 4 |
| UI | React 19, Tailwind CSS 4, shadcn/ui, React Hook Form |
| Password hashing | Argon2id (`@node-rs/argon2`) |
| Excel parsing | SheetJS from `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` |
| Testing | Vitest, Playwright |
| Production | Docker Compose, Nginx, Let's Encrypt |

Version rules:
- Do **not** install `prisma@latest`. It resolves to Prisma 8, which has a different API. This spec is written for Prisma 7.
- Do **not** install `xlsx` from the npm registry. That copy is outdated and has known vulnerabilities.

## 3. Architecture

```
Admin browser ──HTTPS──▶ Nginx (host) ──▶ app container (127.0.0.1:3000) ──▶ db container
External app  ──HTTPS──▶       │
                               └─ /api/v1/*    Bearer token, GET only
                                  /api/admin/* Session cookie, read + write
```

### Folder structure

```
├── Dockerfile                  # provided
├── docker-compose.yml          # provided: app + PostgreSQL
├── docker-compose.hostdb.yml   # provided: app + PostgreSQL installed on the VPS
├── docker-compose.dev.yml      # provided: exposes the database for local development
├── .dockerignore, .gitignore   # provided
├── .env.example                # provided
├── next.config.ts              # provided
├── docker/
│   ├── db-init.sh              # provided
│   └── nginx.conf.example      # provided
├── scripts/
│   ├── convert-categories.mjs  # provided
│   ├── backup.sh               # provided
│   └── create-admin.ts         # to build
├── prisma/{schema.prisma, migrations/}
├── prisma.config.ts
├── public/                     # must exist, even if empty (.gitkeep)
├── src/
│   ├── app/{login, (admin), api/{health, admin, v1}}
│   ├── components/
│   ├── lib/{auth/, rate-limit.ts, pagination.ts, errors.ts, db.ts, env.ts}
│   ├── server/                 # business logic: products, categories, brands, import
│   ├── schemas/                # Zod schemas shared by forms, API and import
│   └── proxy.ts                # UX redirect only; matcher MUST exclude /api
└── tests/
```

Route handlers stay thin: authenticate, validate, call a function in `src/server/`, format the response.

### Next.js 16 rules
- `params`, `searchParams`, `cookies()` and `headers()` are async.
- `middleware.ts` is now `proxy.ts`.
- `next lint` no longer exists. Run `eslint .`.
- Every protected page, route handler and server function **MUST** check authentication itself. Never rely only on `proxy.ts`.
- `next build` must succeed without a real database. Validate environment variables at runtime, not at import time.

## 4. Database

`prisma.config.ts`:

```ts
import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: env("DATABASE_URL") },
});
```

`src/lib/db.ts` (reuse one client across hot reloads):

```ts
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForDb = globalThis as unknown as { prisma?: PrismaClient };

export const db =
  globalForDb.prisma ??
  new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });

if (process.env.NODE_ENV !== "production") globalForDb.prisma = db;
```

`prisma/schema.prisma`:

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/generated/prisma"
}

datasource db {
  provider = "postgresql"
}

enum Status {
  DRAFT
  ACTIVE
  ARCHIVED
}

enum Entity {
  PRODUCT
  CATEGORY
  BRAND
}

enum CategoryKind {
  SITE
  PRODUCT
  PART
  FSG
  INDUSTRY
}

model Admin {
  id           String    @id @default(uuid(7))
  singleton    Boolean   @unique @default(true)
  email        String    @unique
  passwordHash String
  createdAt    DateTime  @default(now())
  updatedAt    DateTime  @updatedAt
  sessions     Session[]
}

model Session {
  id        String   @id @default(uuid(7))
  tokenHash String   @unique
  adminId   String
  admin     Admin    @relation(fields: [adminId], references: [id], onDelete: Cascade)
  expiresAt DateTime
  createdAt DateTime @default(now())
}

model ApiToken {
  id              String    @id @default(uuid(7))
  name            String
  prefix          String
  tokenHash       String    @unique
  rateLimitPerMin Int       @default(120)
  expiresAt       DateTime?
  revokedAt       DateTime?
  lastUsedAt      DateTime?
  createdAt       DateTime  @default(now())
}

model Brand {
  id          String     @id @default(uuid(7))
  name        String
  slug        String     @unique
  description String?
  logoUrl     String?
  websiteUrl  String?
  status      Status     @default(ACTIVE)
  version     Int        @default(1)
  createdAt   DateTime   @default(now())
  updatedAt   DateTime   @updatedAt
  products    Product[]
  categories  Category[]

  @@index([status, createdAt, id])
  @@index([updatedAt, id])
}

model Category {
  id              String       @id @default(uuid(7))
  kind            CategoryKind @default(SITE)
  name            String
  slug            String
  group           String?
  description     String?
  longDescription String?
  icon            String?
  image           String?
  features        String[]     @default([])
  clients         String[]     @default([])
  fsg             String?
  fsc             String?
  brandId         String?
  brand           Brand?       @relation(fields: [brandId], references: [id], onDelete: Restrict)
  partCount       Int?
  sortOrder       Int          @default(0)
  industries      Category[]   @relation("CategoryIndustries")
  industryOf      Category[]   @relation("CategoryIndustries")
  products        Product[]
  status          Status       @default(ACTIVE)
  version         Int          @default(1)
  createdAt       DateTime     @default(now())
  updatedAt       DateTime     @updatedAt

  @@unique([kind, slug])
  @@index([status, createdAt, id])
  @@index([updatedAt, id])
}

model Product {
  id                String    @id @default(uuid(7))
  partNumber        String
  slug              String    @unique
  shortDescription  String
  displayTitle      String?
  description       String?
  nsn               String?
  cage              String?
  fsg               String?
  fsc               String?
  type              String?
  typeSlug          String?
  condition         String?
  stockStatus       String?
  quantityAvailable Int?
  unitPrice         Decimal?  @db.Decimal(12, 2)
  currency          String    @db.Char(3)
  datasheetUrl      String?
  imageUrl          String?
  crossReferences   String[]  @default([])
  tags              String[]  @default([])
  specifications    Json?
  brandId           String?
  brand             Brand?    @relation(fields: [brandId], references: [id], onDelete: Restrict)
  categoryId        String?
  category          Category? @relation(fields: [categoryId], references: [id], onDelete: Restrict)
  status            Status    @default(ACTIVE)
  version           Int       @default(1)
  createdAt         DateTime  @default(now())
  updatedAt         DateTime  @updatedAt

  @@index([partNumber])
  @@index([nsn])
  @@index([cage])
  @@index([fsc])
  @@index([typeSlug])
  @@index([brandId])
  @@index([categoryId])
  @@index([status, createdAt, id])
  @@index([updatedAt, id])
}

model ImportJob {
  id        String   @id @default(uuid(7))
  entity    Entity
  fileName  String
  mode      String
  totalRows Int
  created   Int
  updated   Int
  failed    Int
  errors    Json
  createdAt DateTime @default(now())
}

model RateLimit {
  key         String
  windowStart DateTime @map("window_start")
  count       Int

  @@id([key, windowStart])
  @@map("rate_limits")
}
```

Add to the first migration by hand (create it with `prisma migrate dev --create-only`):

```sql
ALTER TABLE "Admin" ADD CONSTRAINT "admin_singleton" CHECK ("singleton" = true);
```

The unique column plus this check makes a second admin impossible at database level.

## 5. Data formats

### 5.1 Common rules
- Trim all strings. An empty string means "not provided".
- `id` is optional. If given, keep it as the primary key, so legacy IDs such as `prod-01001` and `cat-lm2500` survive. Allowed: letters, digits, `-`, `_`, up to 64 characters. If absent, generate a UUID v7.
- `slug` is lower case with hyphens. Keep a supplied slug. It does not change on rename. To generate: lower case, strip accents, replace each run of other characters with `-`.
- `image`, `imageUrl`, `logoUrl`, `datasheetUrl`: an `http(s)` URL, or a site path starting with a single `/`. Reject `//`.
- `status`: `DRAFT`, `ACTIVE` (default) or `ARCHIVED`.
- `fsg`, `fsc`, `cage`, `nsn` are text, never numbers.

### 5.2 Brand

The source data has no brand file. A brand is the `manufacturer` value. `""`, `NA` and `N/A` mean no brand. `Various` is kept as a normal brand.

Essential: `name`.

```json
[{ "name": "General Electric", "slug": "general-electric", "websiteUrl": "https://example.com" }]
```

Optional: `id`, `slug`, `description`, `logoUrl`, `websiteUrl`, `status`.

### 5.3 Category (unified format)

All five sources become one flat array. `kind` says which one a record came from. Field names follow the site-categories format, which is used most.

Essential: `name`. `kind` defaults to `SITE`. `(kind, slug)` is unique.

```json
[
  {
    "kind": "INDUSTRY",
    "id": "ind-01",
    "name": "Power Generation",
    "slug": "power-generation",
    "icon": "zap",
    "description": "Gas turbine spare parts and field support.",
    "longDescription": "We supply certified gas turbine components.",
    "features": ["Turbine Blades", "Fuel Nozzles"],
    "clients": ["GE Power"],
    "partCount": 12500
  },
  {
    "kind": "SITE",
    "id": "cat-lm2500",
    "name": "LM2500 Gas Turbine Parts",
    "slug": "lm2500",
    "group": "Aero-Derivative Gas Turbines",
    "image": "/images/categories/lm2500.jpg",
    "icon": "plane",
    "features": ["Fuel manifold assemblies"],
    "partCount": 5840
  },
  {
    "kind": "PART",
    "name": "PW/MPA FT8",
    "slug": "pw-mpa-ft8",
    "manufacturer": "Pratt & Whitney",
    "industries": ["power-generation"]
  },
  { "kind": "FSG", "name": "Bearings", "fsg": "31", "fsc": "3110", "icon": "circle" }
]
```

| Legacy source | `kind` | Mapping |
|---|---|---|
| site-categories | `SITE` | Unchanged |
| `productCategories` | `PRODUCT` | `type` dropped, `industryIds` becomes `industries` (slugs) |
| `partCategories` | `PART` | Same, plus `manufacturer` links a brand |
| `fsgCategories` | `FSG` | `slug` generated from `name` |
| `industries` | `INDUSTRY` | `keyParts` becomes `features` |

- `industries` accepts slugs or IDs of `INDUSTRY` records.
- `partCount` is the marketing figure from the source and is editable. The API also returns a computed `productCount` of `ACTIVE` products. Never mix the two.

Convert the legacy files once:

```bash
node scripts/convert-categories.mjs --categories categories.json \
  --site site-categories.json --products Products.json --out converted
```

This writes `converted/categories.unified.json` and `converted/brands.json`. It stops on unmapped fields, unknown industry IDs and duplicates. Input must be valid JSON: comments and trailing commas are rejected.

### 5.4 Product

The import accepts the existing `Products.json` shape as it is.

Essential: `partNumber`, `shortDescription`.

| Input field | Handling |
|---|---|
| `id`, `partNumber`, `shortDescription`, `displayTitle`, `description` | Stored. `partNumber` in upper case. Output `displayTitle` falls back to `shortDescription` |
| `nsn`, `cage`, `fsg`, `fsc`, `type`, `typeSlug`, `condition`, `stockStatus` | Stored as text |
| `manufacturer` | Brand reference |
| `categorySlug`, `category` | Same meaning. A row error if both exist and differ |
| `quantityAvailable` | Integer, 0 or more |
| `unitPrice`, `currency` | Decimal with at most 2 places; ISO 4217 code, default `DEFAULT_CURRENCY` |
| `datasheetUrl`, `imageUrl` | Path or URL |
| `crossReferences`, `tags` | Arrays of strings |
| `specifications` | Object; values are strings or arrays of strings |
| `slug` | Kept, or generated from brand and `partNumber` (`various-hot-8473f`) |
| `createdAt` | Kept when a record is created |
| `updatedAt` | Ignored. The server sets it, because sync depends on it |
| `recordDescription`, `keywords`, `aliases` | Derived, not stored (see below). Warn if the input differs from the derived value |

Derived on output:
- `recordDescription` = `description`
- `keywords` = `tags` joined by spaces
- `aliases` = `[nsn, cage, id]` without empty values

The same part number may exist under different brands. The unique key is `slug`.

NSN: the usual form is `NNNN-NN-NNN-NNNN`. Warn, do not reject, on another form or when its first four digits differ from `fsc`.

## 6. Authentication and security

### 6.1 Admin session
- Verify the password with Argon2id. If the email is unknown, verify against a dummy hash so timing does not reveal it.
- On login, create 32 random bytes. Put the value in a cookie and store only its SHA-256 hash in `Session`.
- Cookie: `HttpOnly`, `SameSite=Lax`, `Path=/`, plus `Secure` in production. Name it `__Host-session` in production and `session` in development.
- Sessions expire after `SESSION_TTL_HOURS` (default 12). Logout deletes the row.
- Login limit: 5 failed attempts per IP per 15 minutes. Do not lock the account, or an attacker could lock out the only admin.
- Every `POST`, `PATCH` and `DELETE` under `/api/admin` **MUST** verify that the `Origin` header equals `APP_URL` (CSRF protection).

### 6.2 API tokens
- Format: `cat_live_` followed by 32 random bytes in base64url.
- Store the SHA-256 hash and the first 16 characters (`prefix`, for display).
- Show the full token **once**, at creation.
- Send it as `Authorization: Bearer <token>`. Never accept it in the query string.
- Reject revoked or expired tokens with `401`.
- Update `lastUsedAt` at most once per minute.
- Tokens are read-only and meant for server-to-server use. Do not enable CORS.

### 6.3 Route protection

| Path | Who can access |
|---|---|
| `/api/admin/auth/login` | Public, rate limited |
| `/api/admin/*` | Admin session only |
| `/api/v1/*` | API token only |
| `/api/health` | Server itself only (blocked at Nginx) |

Use two helpers, `requireAdmin()` and `requireApiToken()`. Add a test that walks every `route.ts` and fails if a non-public handler returns anything other than `401` without credentials.

### 6.4 General
- Validate every input with Zod. Reject unknown fields in `PATCH` bodies.
- Return `Cache-Control: private, no-store` on all API responses.
- Set `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and `Content-Security-Policy: frame-ancestors 'none'`.
- Render imported text as text. Do not use `dangerouslySetInnerHTML`.
- Never expose stack traces or database errors to clients.

## 7. Rate limiting

A sliding-window counter stored in PostgreSQL. No Redis is needed, and limits survive restarts and work across app containers.

```sql
INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 1)
ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
RETURNING count;
```

`used = current_count + previous_count × (1 − elapsed_fraction_of_current_window)`

| Key | Limit |
|---|---|
| `token:{id}` | `rateLimitPerMin` of that token (default 120 per minute) |
| `badtoken:{ip}` | 30 invalid token attempts per minute |
| `login:{ip}` | 5 failed logins per 15 minutes |

- Order for external requests: read header, find token, apply limit, run query.
- Send `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on authenticated responses.
- Over the limit: `429` with `Retry-After`.
- Take the client IP from `X-Real-IP`, set by Nginx. This is safe only because Next.js listens on `127.0.0.1`.
- Delete rows older than 1 hour with a scheduled job.

## 8. API contract

### 8.1 External API (Bearer token, GET only)

`{entity}` is `products`, `categories` or `brands`.

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/{entity}` | Paginated list of `ACTIVE` records |
| `GET /api/v1/{entity}/{idOrSlug}` | One `ACTIVE` record, else `404` |
| `GET /api/v1/{entity}/changes` | Incremental sync |

List query parameters:

| Parameter | Default | Notes |
|---|---|---|
| `page` | 1 | 1 or more |
| `limit` | 20 | 1 to 100 |
| `sort` | `-createdAt` | `createdAt`, `name`; prefix `-` for descending. Products use `shortDescription` in place of `name`, and add `unitPrice`. Categories add `sortOrder` |
| `q` | none | Case-insensitive. Products: part number, NSN, short description. Others: name |

Extra filters:
- Products: `category`, `brand` (slugs), `partNumber`, `nsn`, `cage`, `fsg`, `fsc`, `typeSlug`, `condition`, `stockStatus`, `crossReference`
- Categories: `kind`, `group`, `industry` (slug), `fsg`, `fsc`

Always add `id` as the final sort key so pages are stable.

A category slug is only unique within a kind. `GET /api/v1/categories/{slug}` assumes `kind=SITE` unless `?kind=` is given. A product category slug is resolved in the order `PRODUCT`, `SITE`, `PART`. `FSG` and `INDUSTRY` records are not assigned to products.

Product responses use the same field names as `Products.json`, so the consuming site needs few changes. `unitPrice` is a JSON number (stored as decimal).

```json
{
  "data": [
    {
      "id": "prod-01001",
      "partNumber": "HOT-8473F",
      "slug": "various-hot-8473f",
      "shortDescription": "Turbine blade assembly",
      "displayTitle": "Turbine blade assembly",
      "manufacturer": "Various",
      "category": "hot-stock",
      "categorySlug": "hot-stock",
      "quantityAvailable": 7,
      "unitPrice": 34778,
      "currency": "USD",
      "updatedAt": "2026-04-18T10:13:13.828Z"
    }
  ],
  "pagination": { "page": 1, "limit": 20, "total": 134, "totalPages": 7 }
}
```

The example is shortened. Responses include all public fields. If a brand or category is not `ACTIVE`, return `null` for it. When a brand name or category slug changes, update `updatedAt` on its products so that sync picks them up.

**Sync endpoint:** `?cursor=<opaque>&limit=100`
- Keyset pagination ordered by (`updatedAt`, `id`). Omit `cursor` to start from the beginning.
- Returns `{ "data": [...], "nextCursor": "...", "hasMore": true }`. Return a cursor even when `hasMore` is false, so the client can resume later.
- Records that are not `ACTIVE` contain only `id`, `status` and `updatedAt`, so clients can remove them.
- Only return rows updated more than 2 minutes ago, so that slow import transactions are not skipped.

Example:

```bash
curl -H "Authorization: Bearer $CATALOG_TOKEN" \
  "https://catalog.example.com/api/v1/products?page=1&limit=20"
```

### 8.2 Admin API (session)

| Method and path | Purpose |
|---|---|
| `POST /api/admin/auth/login` | Log in |
| `POST /api/admin/auth/logout` | Log out |
| `GET /api/admin/{entity}` | List all statuses, with `status` filter |
| `GET /api/admin/{entity}/{id}` | Get one |
| `PATCH /api/admin/{entity}/{id}` | Partial update |
| `POST /api/admin/import/{entity}` | Bulk import |
| `GET /api/admin/import/templates/{entity}?format=xlsx\|json` | Download template |
| `GET /api/admin/imports` | Import history |
| `GET`, `POST /api/admin/tokens` | List, create token |
| `DELETE /api/admin/tokens/{id}` | Revoke token |

`PATCH` rules:
- The body must include `version`. If it is stale, return `409`. Increment it on each successful update.
- A missing field is unchanged. `null` clears an optional field.

### 8.3 Errors

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid input", "details": [{ "field": "price", "message": "Must be 0 or more" }] } }
```

| Status | Code |
|---|---|
| 400 | `BAD_REQUEST`, `VALIDATION_ERROR` |
| 401 | `UNAUTHORIZED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 413 | `FILE_TOO_LARGE` |
| 415 | `UNSUPPORTED_FILE_TYPE` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |

## 9. Bulk import

`POST /api/admin/import/{entity}?dryRun=true|false&mode=create|upsert&createMissingBrands=true|false` as `multipart/form-data`, field `file`.

**Limits:** `.json` or `.xlsx`, at most 10 MB and 5,000 data rows. Split larger catalogs. Check size before parsing. Validate the content, not only the extension.

**Flow**
1. The user uploads a file. The UI calls with `dryRun=true`.
2. The server parses and validates, writes nothing, and returns counts plus row errors.
3. The user confirms. The UI sends the same file with `dryRun=false`.
4. The server validates again, writes all valid rows in one transaction (timeout 60 s), skips invalid rows and saves an `ImportJob`.

**Matching and modes**

A row matches an existing record by `id` if it has one. Otherwise by `slug` (brands, products) or `(kind, slug)` (categories). A new `id` whose slug is already taken is a row error.

- `create` (default): an existing match is a row error.
- `upsert`: an existing match is updated. **Blank or missing values never erase stored data.**
- A duplicate key within one file is an error for the later rows.

**References and order**
- Import brands, then categories, then products.
- `manufacturer`, `categorySlug` and `industries` accept a slug, an ID or (brands only) an exact name, case-insensitive.
- An unknown reference is a row error. With `createMissingBrands=true` (default `false`), unknown manufacturers are created and listed in the preview.
- Within one category file, process `INDUSTRY` rows first.

**Parsing**
- JSON: a top-level array of objects. Report a parse error with its position.
- Excel: first sheet only, header row = field names, use cell values and never evaluate formulas.
- Excel arrays (`features`, `clients`, `industries`, `tags`, `crossReferences`): values separated by `|`.
- Excel `specifications`: a JSON object as text.
- Read codes and part numbers as text. Warn in the template that Excel removes leading zeros from numeric cells.
- Unknown columns produce a warning.
- Row numbers in errors match the spreadsheet (header is row 1). For JSON, report the array position starting at 1.

**Response**

```json
{
  "dryRun": true,
  "totalRows": 100,
  "toCreate": 95,
  "toUpdate": 0,
  "failed": 5,
  "errors": [{ "row": 7, "field": "slug", "message": "Product already exists" }],
  "warnings": []
}
```

## 10. Frontend

| Route | Contents |
|---|---|
| `/login` | Email and password form, generic error message |
| `/dashboard` | Record counts and recent imports |
| `/products`, `/categories`, `/brands` | Table with search, status filter (and kind filter for categories), pagination, edit button |
| `/{entity}/[id]` | Edit form with all fields |
| `/import` | Choose entity and mode, download template, drop file, preview, confirm, result |
| `/tokens` | Create (name, limit, expiry), copy once, list, revoke with confirmation |

Requirements:
- Unauthenticated visitors are redirected to `/login`.
- Server Components for data reads, Client Components for forms and upload.
- Share Zod schemas between forms and API.
- Show field-level errors, loading, empty and error states. Disable buttons while submitting.
- Warn before leaving a form with unsaved changes.
- On `409`, tell the user the record changed and offer to reload.
- Keep search, filter and page number in the URL.
- Keyboard accessible, labelled inputs, usable on a phone.

## 11. Super-admin script

```bash
docker compose run --rm admin                                               # create
docker compose run --rm admin npm run create-admin -- --reset-password      # reset
```

Without Docker: `npm run create-admin`.

`scripts/create-admin.ts` MUST:
- Load `.env` when present, otherwise use the environment.
- Also accept `ADMIN_EMAIL` and `ADMIN_PASSWORD` from the environment for automation.
- Require a password of at least 12 characters.
- Refuse to create a second admin, with a clear message and a non-zero exit code.
- Never print the password or its hash.

## 12. Configuration

Copy `.env.example` to `.env`. It documents every variable. Generate passwords with `openssl rand -hex 24` (hex is safe inside a database URL).

`package.json` scripts:

```json
{
  "dev": "next dev",
  "build": "prisma generate && next build",
  "typecheck": "tsc --noEmit",
  "lint": "eslint .",
  "test": "vitest run",
  "test:e2e": "playwright test",
  "db:migrate": "prisma migrate dev",
  "db:deploy": "prisma migrate deploy",
  "create-admin": "tsx scripts/create-admin.ts"
}
```

`dotenv`, `xlsx` and other runtime imports belong in `dependencies`. `tsx` and `prisma` may stay in `devDependencies`, because the `tools` image installs them.

### Local development

```bash
cp .env.example .env      # set passwords; APP_URL=http://localhost:3000
                          # DATABASE_URL must use the APP_DB_PASSWORD value
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db
docker compose exec db psql -U postgres -c 'ALTER ROLE catalog_app CREATEDB'
npm ci
npm run db:migrate
npx prisma generate
npm run create-admin
npm run dev
```

`CREATEDB` is for Prisma's shadow database. Do this on development machines only. The first `package-lock.json` comes from the initial `npm install`; the Dockerfile needs it.

## 13. Deployment (Hostinger VPS, Ubuntu 24.04)

### 13.1 Server setup
1. Create a deploy user. Use SSH keys and disable password and root login.
2. Firewall: `ufw allow OpenSSH && ufw allow 80,443/tcp && ufw enable`.
3. Install Docker Engine with the Compose plugin, Nginx and Certbot.
4. On a VPS with 2 GB RAM or less, add swap so that the image build does not run out of memory.

### 13.2 Docker services

| Service | Role |
|---|---|
| `db` | PostgreSQL 17 with a named volume. No published port |
| `migrate` | Applies migrations, then exits. `app` waits for it |
| `app` | Standalone Next.js server, non-root, on `127.0.0.1:3000` |
| `admin` | Runs on demand to create or reset the super-admin |

### 13.3 First deploy

```bash
git clone <repo> /opt/catalog && cd /opt/catalog
cp .env.example .env && nano .env && chmod 600 .env
docker compose up -d --build
docker compose run --rm admin
docker compose ps
```

Database passwords are applied only when the volume is first created. Changing `.env` later does not change them.

### 13.4 Updates

```bash
./scripts/backup.sh
git pull
docker compose up -d --build
```

Expect a brief interruption while the app container is replaced. **Never run `docker compose down -v`**: `-v` deletes the database.

### 13.5 Using PostgreSQL already installed on the VPS

Use this instead of 13.3 if you want the database outside Docker.

```bash
sudo -u postgres createuser --pwprompt catalog_app
sudo -u postgres createdb --owner=catalog_app catalog
# set DATABASE_URL in .env (host 127.0.0.1)
docker compose -f docker-compose.hostdb.yml up -d --build
docker compose -f docker-compose.hostdb.yml run --rm admin
```

PostgreSQL must listen on localhost only. Pass `-f docker-compose.hostdb.yml` on every Compose command, and replace `backup.sh`'s `docker compose exec` line with a host `pg_dump`.

### 13.6 Nginx and HTTPS

Copy `docker/nginx.conf.example` to `/etc/nginx/sites-available/catalog`, set the domain, link it into `sites-enabled`, then:

```bash
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d catalog.example.com
```

Add an HSTS header to the HTTPS server block. `GET /api/health` returns `200` when the database is reachable and `503` otherwise, with no other detail.

### 13.7 Backups and operations
- Schedule `scripts/backup.sh` with cron (see the file header). It keeps 14 days.
- Copy backups **off the VPS**.
- Test a restore before going live, then every quarter:
  `docker compose exec -T db sh -c 'createdb -U postgres restore_test && pg_restore -U postgres -d restore_test' < backups/<file>.dump`, then drop `restore_test`.
- View logs with `docker compose logs -f app`. Write structured JSON logs with a request ID.
- Apply OS, image and dependency security updates monthly, and urgent Next.js patches immediately.

## 14. Testing

| Level | Must cover |
|---|---|
| Unit | Slugs, schemas, pagination, rate-limit math, JSON and Excel parsing, legacy category conversion |
| Integration (real test database) | Auth on every route, token revoke and expiry, `429`, import create and upsert, blank values preserved, version conflict |
| End to end | Login, import brands then categories then products, edit a product, create a token, call the API |

Never run tests against the production database.

## 15. Build plan

| Phase | Deliverable | Verify |
|---|---|---|
| 1 | Project setup, env validation, schema, migration | Migration applies to an empty database |
| 2 | Admin script, login, logout, guards | A second admin cannot be created |
| 3 | Admin list, get, patch APIs and screens | Stale `version` returns `409` |
| 4 | Bulk import and templates | Converted brands and categories, then `Products.json`, import without errors |
| 5 | Tokens, external API, pagination, rate limit | Request over the limit returns `429` |
| 6 | Tests, security headers, health check, CI | All checks pass |
| 7 | Verify provided Docker files and backup | `docker compose up -d --build` works on a clean machine; restore succeeds |

## 16. Production acceptance checklist

- [ ] No non-public API route works without credentials
- [ ] An API token cannot create, change or delete anything
- [ ] A session cookie does not grant access to `/api/v1`, and a token does not grant access to `/api/admin`
- [ ] Revoked and expired tokens return `401`
- [ ] `limit=1000` is rejected with `400`
- [ ] `DRAFT` and `ARCHIVED` details never appear in the external API
- [ ] Re-importing a file in `upsert` mode creates no duplicates
- [ ] An 11 MB upload is rejected
- [ ] Ports 3000 and 5432 are unreachable from the internet
- [ ] HTTPS works and certificate renewal is tested (`certbot renew --dry-run`)
- [ ] A backup has been restored successfully
- [ ] `npm audit` shows no unresolved high or critical issues
- [ ] Data survives `docker compose down` followed by `up -d`
- [ ] The app database role is not a PostgreSQL superuser
