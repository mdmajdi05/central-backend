import * as XLSX from "xlsx";
import { AppError } from "@/lib/errors";
import type { Entity } from "@/generated/prisma/client";

export interface ParsedRow {
  /** 1-based position: spreadsheet row number (header=1, first data=2) or JSON/NDJSON/CSV record position */
  rowNumber: number;
  data: Record<string, unknown>;
}

export const ARRAY_FIELDS = new Set([
  "features",
  "clients",
  "industries",
  "categories",
  "tags",
  "crossReferences",
]);

export const JSON_OBJECT_FIELDS = new Set(["specifications"]);

export const TEXT_CODE_FIELDS = new Set(["fsg", "fsc", "cage", "nsn", "partNumber"]);

export function escapeCsvFormula(value: string): string {
  // Prevent CSV formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw =
    typeof value === "string"
      ? value
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  const safe = escapeCsvFormula(raw);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function isZipMagic(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    buf[2] === 0x03 &&
    buf[3] === 0x04
  );
}

export function detectFileFormat(
  fileName: string,
  buffer: Buffer
): "json" | "xlsx" | "ndjson" | "csv" {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".xlsx")) {
    if (!isZipMagic(buffer)) {
      throw new AppError(
        415,
        "UNSUPPORTED_FILE_TYPE",
        "File does not appear to be a valid .xlsx spreadsheet"
      );
    }
    return "xlsx";
  }
  if (lower.endsWith(".ndjson") || lower.endsWith(".jsonl")) {
    return "ndjson";
  }
  if (lower.endsWith(".csv")) {
    return "csv";
  }
  if (lower.endsWith(".json")) {
    const sample = buffer
      .subarray(0, 64)
      .toString("utf8")
      .replace(/^\uFEFF/, "")
      .trimStart();
    if (!sample.startsWith("[")) {
      throw new AppError(
        400,
        "BAD_REQUEST",
        "JSON import must be a top-level array of objects"
      );
    }
    return "json";
  }

  throw new AppError(
    415,
    "UNSUPPORTED_FILE_TYPE",
    "Only .ndjson, .csv, .json, and .xlsx files are supported"
  );
}

export function normalizeTabularRow(
  rawObj: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, cellVal] of Object.entries(rawObj)) {
    const strVal =
      cellVal === undefined || cellVal === null ? "" : String(cellVal).trim();
    if (ARRAY_FIELDS.has(key)) {
      out[key] =
        strVal === ""
          ? undefined
          : strVal
              .split("|")
              .map((s) => s.trim())
              .filter(Boolean);
    } else if (JSON_OBJECT_FIELDS.has(key)) {
      if (strVal === "") {
        out[key] = undefined;
      } else {
        try {
          out[key] = JSON.parse(strVal);
        } catch {
          out[key] = strVal;
        }
      }
    } else if (TEXT_CODE_FIELDS.has(key)) {
      out[key] = strVal === "" ? undefined : strVal;
    } else {
      out[key] = strVal === "" ? undefined : strVal;
    }
  }
  return out;
}

export function parseXlsxBuffer(buffer: Buffer, maxRows: number): ParsedRow[] {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, {
      type: "buffer",
      cellFormula: false,
      cellDates: false,
      raw: false,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid Excel file";
    throw new AppError(400, "BAD_REQUEST", `Excel parse error: ${msg}`);
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new AppError(400, "BAD_REQUEST", "Excel file contains no sheets");
  }
  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet) {
    throw new AppError(400, "BAD_REQUEST", "First sheet could not be read");
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    raw: false,
    blankrows: false,
  });

  if (matrix.length === 0) {
    return [];
  }

  const headerRow = (matrix[0] ?? []).map((cell) => String(cell ?? "").trim());
  if (headerRow.every((h) => h === "")) {
    throw new AppError(400, "BAD_REQUEST", "Header row is empty");
  }

  const dataRows = matrix.slice(1);
  if (dataRows.length > maxRows) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      `Too many rows (${dataRows.length}). Maximum allowed for XLSX is ${maxRows}. Use NDJSON, CSV, or JSON array for larger files.`
    );
  }

  const rows: ParsedRow[] = [];
  for (let i = 0; i < dataRows.length; i++) {
    const rawRow = dataRows[i] ?? [];
    const obj: Record<string, unknown> = {};
    let hasAnyValue = false;
    for (let c = 0; c < headerRow.length; c++) {
      const key = headerRow[c];
      if (!key) continue;
      const cellVal = rawRow[c];
      if (cellVal !== undefined && cellVal !== null && String(cellVal).trim() !== "") {
        hasAnyValue = true;
      }
      obj[key] = cellVal;
    }
    if (!hasAnyValue) continue;
    rows.push({
      rowNumber: i + 2,
      data: normalizeTabularRow(obj),
    });
  }

  return rows;
}

export function parseJsonBuffer(buffer: Buffer, maxRows: number): ParsedRow[] {
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid JSON";
    throw new AppError(400, "BAD_REQUEST", `JSON parse error: ${msg}`);
  }

  if (!Array.isArray(parsed)) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      "JSON import must be a top-level array of objects"
    );
  }
  if (parsed.length > maxRows) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      `Too many rows (${parsed.length}). Maximum allowed is ${maxRows}.`
    );
  }

  return parsed.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new AppError(
        400,
        "BAD_REQUEST",
        `Row ${idx + 1}: expected a JSON object`
      );
    }
    return {
      rowNumber: idx + 1,
      data: item as Record<string, unknown>,
    };
  });
}

export function parseImportBuffer(
  fileName: string,
  buffer: Buffer,
  maxRows: number
): { format: "json" | "xlsx"; rows: ParsedRow[] } {
  const format = detectFileFormat(fileName, buffer);
  if (format === "json") {
    return { format, rows: parseJsonBuffer(buffer, maxRows) };
  }
  if (format === "xlsx") {
    return { format, rows: parseXlsxBuffer(buffer, maxRows) };
  }
  throw new AppError(
    415,
    "UNSUPPORTED_FILE_TYPE",
    "Use the streaming import pipeline for NDJSON and CSV files"
  );
}

const TEMPLATES: Record<Entity, Record<string, unknown>[]> = {
  BRAND: [
    {
      name: "General Electric",
      slug: "general-electric",
      description: "Gas turbine and aerospace propulsion manufacturer.",
      logoUrl: "",
      status: "ACTIVE",
    },
  ],
  CATEGORY: [
    {
      id: "cat-power-generation",
      name: "Power Generation",
      slug: "power-generation",
      icon: "zap",
      description: "Gas turbine spare parts and field support.",
      longDescription: "Certified gas turbine components for utility plants.",
      features: ["Turbine Blades", "Fuel Nozzles"],
      clients: ["GE Power"],
      fsc: "",
      partCount: 12500,
      sortOrder: 1,
      status: "ACTIVE",
    },
    {
      id: "cat-lm2500",
      name: "LM2500 Gas Turbine Parts",
      slug: "lm2500",
      icon: "plane",
      image: "/images/categories/lm2500.jpg",
      features: ["Fuel manifold assemblies"],
      industries: ["power-generation"],
      partCount: 5840,
      sortOrder: 10,
      status: "ACTIVE",
    },
  ],
  PRODUCT: [
    {
      id: "prod-01001",
      partNumber: "HOT-8473F",
      slug: "various-hot-8473f",
      shortDescription: "Turbine blade assembly",
      displayTitle: "Turbine blade assembly",
      description: "Precision-cast first-stage turbine blade assembly.",
      nsn: "2840-01-234-5678",
      cage: "1A2B3",
      fsg: "28",
      fsc: "2840",
      type: "Turbine Parts",
      typeSlug: "turbine-parts",
      condition: "New",
      stockStatus: "In Stock",
      manufacturer: "General Electric",
      categories: ["lm2500"],
      quantityAvailable: 7,
      imageUrl: "",
      crossReferences: ["ALT-8473F", "GE-8473F"],
      tags: ["turbine", "blade", "lm2500"],
      specifications: { Material: "Nickel Superalloy", Stage: "1st" },
      status: "ACTIVE",
    },
  ],
};

export function generateTemplateBuffer(
  entity: Entity,
  format: "json" | "xlsx" | "csv" | "ndjson"
): { buffer: Buffer; contentType: string; fileName: string } {
  const sample = TEMPLATES[entity];
  const baseName = `${entity.toLowerCase()}-template`;

  if (format === "json") {
    return {
      buffer: Buffer.from(JSON.stringify(sample, null, 2) + "\n", "utf8"),
      contentType: "application/json; charset=utf-8",
      fileName: `${baseName}.json`,
    };
  }

  if (format === "ndjson") {
    const lines = sample.map((row) => JSON.stringify(row)).join("\n") + "\n";
    return {
      buffer: Buffer.from(lines, "utf8"),
      contentType: "application/x-ndjson; charset=utf-8",
      fileName: `${baseName}.ndjson`,
    };
  }

  const flatRows = sample.map((item) => {
    const out: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(item)) {
      if (Array.isArray(v)) {
        out[k] = v.join("|");
      } else if (v && typeof v === "object") {
        out[k] = JSON.stringify(v);
      } else if (v === null || v === undefined) {
        out[k] = "";
      } else {
        out[k] = v as string | number;
      }
    }
    return out;
  });

  if (format === "csv") {
    const headers = Object.keys(flatRows[0] ?? {});
    const lines = [
      headers.map(csvCell).join(","),
      ...flatRows.map((row) => headers.map((h) => csvCell(row[h])).join(",")),
    ];
    return {
      buffer: Buffer.from(lines.join("\n") + "\n", "utf8"),
      contentType: "text/csv; charset=utf-8",
      fileName: `${baseName}.csv`,
    };
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(flatRows);
  XLSX.utils.book_append_sheet(wb, ws, entity);

  const notes = XLSX.utils.aoa_to_sheet([
    ["Catalog Admin Import Notes"],
    ["1. Header row (row 1) must match field names exactly."],
    [
      "2. WARNING: Excel strips leading zeros from numeric cells. Format fsg, fsc, cage, nsn, and partNumber columns as Text before entering values.",
    ],
    [
      "3. Array columns (features, clients, industries, categories, tags, crossReferences) use '|' as the separator.",
    ],
    [
      '4. specifications column must be a valid JSON object as text (e.g. {"Material":"Steel"}).',
    ],
    ["5. Blank cells in upsert mode never erase existing stored data."],
    ["6. Import order: BRAND first, then CATEGORY, then PRODUCT."],
    [
      "7. For files larger than 10 MB or 5,000 rows, use NDJSON, CSV, or JSON array (up to 1 GB).",
    ],
  ]);
  XLSX.utils.book_append_sheet(wb, notes, "Notes");

  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return {
    buffer,
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    fileName: `${baseName}.xlsx`,
  };
}
