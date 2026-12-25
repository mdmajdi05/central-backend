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
