#!/usr/bin/env node
// Converts the legacy category files into the unified import format (README section 5).
// Usage: node scripts/convert-categories.mjs --categories categories.json \
//          --site site-categories.json [--products Products.json] [--out converted]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    categories: { type: "string" },
    site: { type: "string" },
    products: { type: "string" },
    out: { type: "string", default: "converted" },
  },
});

const errors = [];
const warnings = [];

function load(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    console.error(`Cannot read ${path}: ${e.message}`);
    console.error("Check for comments or trailing commas; JSON allows neither.");
    process.exit(1);
  }
}

const slugify = (s) =>
  String(s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const clean = (obj) =>
  Object.fromEntries(Object.entries(obj).filter(
    ([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length)));

const maker = (m) => (/^(|na|n\/a)$/i.test(String(m ?? "").trim()) ? undefined : String(m).trim());

const BASE = ["id", "name", "slug", "description", "icon", "partCount", "sortOrder"];
const SOURCES = {
  industries: ["INDUSTRY", ["longDescription", "keyParts", "clients"]],
  site: ["SITE", ["group", "image", "features"]],
  productCategories: ["PRODUCT", ["type", "industryIds"]],
  partCategories: ["PART", ["type", "industryIds", "manufacturer"]],
  fsgCategories: ["FSG", ["fsg", "fsc"]],
};

const legacy = args.categories ? load(args.categories) : {};
const rows = { ...legacy, site: args.site ? load(args.site) : [] };

for (const key of Object.keys(legacy)) {
  if (!SOURCES[key] || key === "site") errors.push(`Unknown top-level key "${key}"`);
}

const industrySlug = new Map(
  (legacy.industries ?? []).map((i) => [i.id, i.slug || slugify(i.name)]));

const categories = [];
const brands = new Map();
const addBrand = (name) => {
  const n = maker(name);
  if (n && !brands.has(slugify(n))) brands.set(slugify(n), { name: n, slug: slugify(n) });
};

for (const [source, [kind, extra]] of Object.entries(SOURCES)) {
  for (const [i, row] of (rows[source] ?? []).entries()) {
    const at = `${source}[${i}]`;
    const unknown = Object.keys(row).filter((k) => !BASE.includes(k) && !extra.includes(k));
    if (unknown.length) errors.push(`${at}: unmapped field(s) ${unknown.join(", ")}`);

    const slug = row.slug || slugify(row.name);
    if (!row.name || !slug) errors.push(`${at}: name is missing or has no usable slug`);

    const industries = (row.industryIds ?? []).map((id) => {
      if (!industrySlug.has(id)) errors.push(`${at}: unknown industry id ${id}`);
      return industrySlug.get(id);
    }).filter(Boolean);

    if (source === "partCategories") addBrand(row.manufacturer);

    categories.push(clean({
      kind, id: row.id, name: row.name, slug,
      group: row.group, description: row.description, longDescription: row.longDescription,
      icon: row.icon, image: row.image,
      features: row.features ?? row.keyParts, clients: row.clients, industries,
      fsg: row.fsg, fsc: row.fsc, manufacturer: maker(row.manufacturer),
      partCount: row.partCount, sortOrder: row.sortOrder,
    }));
  }
}

const seen = new Set();
for (const c of categories) {
  for (const key of [c.id && `id ${c.id}`, `${c.kind} slug ${c.slug}`]) {
    if (!key) continue;
    if (seen.has(key)) errors.push(`Duplicate ${key}`);
    seen.add(key);
  }
}

for (const p of args.products ? load(args.products) : []) {
  addBrand(p.manufacturer);
  const slug = p.categorySlug || p.category;
  if (slug && !categories.some((c) => ["PRODUCT", "SITE", "PART"].includes(c.kind) && c.slug === slug)) {
    warnings.push(`Product ${p.id ?? p.partNumber}: category "${slug}" not found`);
  }
}

for (const w of new Set(warnings)) console.warn(`WARNING ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`ERROR ${e}`);
  console.error(`${errors.length} error(s). Nothing written.`);
  process.exit(1);
}

mkdirSync(args.out, { recursive: true });
const save = (file, data) =>
  writeFileSync(join(args.out, file), JSON.stringify(data, null, 2) + "\n");
save("categories.unified.json", categories);
save("brands.json", [...brands.values()]);
console.log(`Wrote ${categories.length} categories and ${brands.size} brands to ${args.out}/`);
