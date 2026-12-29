# Design Decisions

Record of ambiguities resolved and adjustments made while building Catalog Admin.

## 1. Environment variable validation
- `src/lib/env.ts` validates environment variables lazily at runtime via `getEnv()` rather than at module import time so `next build` succeeds without a live database or full `.env`.

## 2. Session and token hashing
- Both admin sessions and API tokens use 32 cryptographically random bytes encoded in `base64url` and stored only as SHA-256 hex hashes.
- API tokens use the prefix `cat_live_` followed by 32 random bytes in `base64url`, and store the first 16 characters in `prefix` for UI identification.
- Cookie name is `__Host-session` when `NODE_ENV === "production"` (with `Secure`), and `session` in development.

## 3. Product `currency` default
- `Product.currency` is stored as `Char(3)` ISO 4217 uppercase code, defaulting to `DEFAULT_CURRENCY` from env (default `USD`).

## 4. Import matching and upsert semantics
- On `upsert`, blank/missing/undefined values never erase stored fields.
- On `PATCH` in the admin API, missing fields are unchanged and `null` clears optional fields.
- When a `Brand.name` or `Category.slug` changes via `PATCH` or `upsert`, `updatedAt` is bumped on all linked `Product` records so `/api/v1/products/changes` picks up the change.

## 5. TypeScript & ESLint configuration
- `tsconfig.json` excludes `src/generated` and enables `strict: true` and `noUncheckedIndexedAccess: true`.
- `eslint.config.mjs` uses ESLint 9 flat config with `eslint-config-next/core-web-vitals` and `eslint-config-next/typescript` (no `next lint` in Next.js 16).

## 6. Products belong to multiple categories
- `Product` ↔ `Category` is many-to-many via `ProductCategory`, with `isPrimary`, `sortOrder`, and a partial unique index guaranteeing at most one primary category per product.
- Migration backfills existing `Product.categoryId` values as primary links, then drops the old column.
- Public API stays backward compatible: `category` / `categorySlug` return the primary ACTIVE category, and the new `categories` array lists all ACTIVE linked categories (primary first). Admin API additionally exposes per-link status/`isPrimary`/`sortOrder` and `categoryId` (primary).
- Admin PATCH accepts `categoryIds` (ordered, first is primary). Legacy `categoryId` is still accepted (sets/clears the full list to that single category) but cannot be combined with `categoryIds`.
- Product import accepts `categories` (ordered array; pipe-separated in tabular formats) alongside legacy `categorySlug` / `category`; blank/missing values never erase stored category links on upsert.
- Category rename (name or slug) and deletion bump `updatedAt` on all linked products so `/api/v1/products/changes` sync picks up the change.
- Brand ↔ Category remains one-to-many (`Category.brandId`); a brand can have many categories.

## 7. Product uniqueness
- A product is unique by `(partNumber, brandId)` (part number + manufacturer) rather than `partNumber` alone, so the same part number may exist under different manufacturers.
- The database enforces this with a unique index using `NULLS NOT DISTINCT`, so products without a manufacturer also cannot share a part number.
- Import matching, within-file duplicate detection, and admin `PATCH` conflict checks use the same `(partNumber, manufacturer/brand)` key.
