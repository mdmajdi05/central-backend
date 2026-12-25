#!/usr/bin/env node
// Generates test import files of any row count / format for load testing.
// Usage: node scripts/generate-test-import.mjs --entity PRODUCT --format ndjson --rows 10000 --out test-products.ndjson
import fs from "node:fs";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    entity: { type: "string", default: "PRODUCT" },
    format: { type: "string", default: "ndjson" },
    rows: { type: "string", default: "1000" },
    out: { type: "string", default: "test-import.ndjson" },
  },
});

const entity = args.entity.toUpperCase();
const format = args.format.toLowerCase();
const count = Math.max(1, Number(args.rows) || 1000);
const outStream = fs.createWriteStream(args.out, { encoding: "utf8" });

function makeRecord(i) {
  if (entity === "BRAND") {
    return {
      name: `Test Brand ${i}`,
      slug: `test-brand-${i}`,
      description: `Description with line separator\u2028for brand ${i}`,
      status: "ACTIVE",
      customVendorCode: `V-${i}`,
    };
  }
  if (entity === "CATEGORY") {
    return {
      name: `Test Category ${i}`,
      slug: `test-category-${i}`,
      description: `Category description ${i}`,
      features: ["Blades", "Nozzles"],
      status: "ACTIVE",
      extraMeta: `meta-${i}`,
    };
  }
  return {
    partNumber: `PN-${String(i).padStart(7, "0")}`,
    slug: `test-pn-${i}`,
    shortDescription: `Turbine assembly part\u2028#${i}`,
    description: `Detailed aerospace part record ${i}`,
    nsn: `2840-01-000-${String(i % 10000).padStart(4, "0")}`,
    cage: "1A2B3",
    fsg: "28",
    fsc: "2840",
    quantityAvailable: i % 100,
    tags: ["turbine", "test"],
    specifications: { Material: "Nickel Superalloy", Index: String(i) },
    status: "ACTIVE",
    unknownExtraField: `extra-${i}`,
  };
}

if (format === "json") {
  outStream.write("[\n");
}

for (let i = 1; i <= count; i++) {
  const rec = makeRecord(i);
  if (format === "ndjson") {
    outStream.write(JSON.stringify(rec) + "\n");
  } else if (format === "json") {
    outStream.write(JSON.stringify(rec) + (i < count ? ",\n" : "\n"));
  } else if (format === "csv") {
    if (i === 1) {
      outStream.write(Object.keys(rec).join(",") + "\n");
    }
    const vals = Object.values(rec).map((v) => {
      const s = Array.isArray(v)
        ? v.join("|")
        : v && typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    });
    outStream.write(vals.join(",") + "\n");
  }
}

if (format === "json") {
  outStream.write("]\n");
}

outStream.end(() => {
  console.log(`Generated ${count} ${entity} rows as ${format} -> ${args.out}`);
});
