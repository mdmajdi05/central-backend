import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import split2 from "split2";
import { parse as csvParse } from "csv-parse";
import { parser as jsonParser } from "stream-json";
import streamArray from "stream-json/streamers/stream-array.js";
import { normalizeTabularRow, parseXlsxBuffer } from "./import-parser";

const MAX_RECORD_BYTES = 1024 * 1024; // 1 MB per record

export interface StreamedRecord {
  rowNumber: number;
  raw: unknown;
  data: Record<string, unknown> | null;
  error?: string;
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export function containsNulOrInvalidUtf8(str: string): string | null {
  if (str.includes("\u0000")) {
    return "Record contains NUL character (\\0)";
  }
  return null;
}

export async function computeFileSha256(filePath: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

function validateUtf8Chunk(buf: Buffer): string | null {
  try {
    return utf8Decoder.decode(buf);
  } catch {
    return null;
  }
}

/**
 * Streams records from NDJSON, CSV, JSON array, or XLSX file on disk.
 * Memory stays bounded regardless of file size for NDJSON/CSV/JSON.
 */
export async function* streamImportRecords(
  filePath: string,
  format: string,
  maxXlsxRows = 5000
): AsyncGenerator<StreamedRecord> {
  const fmt = format.toLowerCase();

  if (fmt === "ndjson" || fmt === "jsonl") {
    let rowNumber = 0;
    const rawStream = fs.createReadStream(filePath);
    // Keep raw buffers so we can detect invalid UTF-8 bytes strictly
    const lineStream = rawStream.pipe(
      split2(/\r?\n/, (line: Buffer | string) => line, {
        maxLength: MAX_RECORD_BYTES + 1,
      })
    );

    // split2 decodes UTF-8 by default; read with Buffer by passing no encoding
    let isFirst = true;
    for await (const rawLine of lineStream) {
      const buf = Buffer.isBuffer(rawLine)
        ? rawLine
        : Buffer.from(String(rawLine), "utf8");
      if (buf.length > MAX_RECORD_BYTES) {
        rowNumber++;
        yield {
          rowNumber,
          raw: { truncated: buf.subarray(0, 256).toString("utf8") },
          data: null,
          error: "Record exceeds 1 MB limit",
        };
        continue;
      }
      if (buf.includes(0x00)) {
        rowNumber++;
        yield {
          rowNumber,
          raw: null,
          data: null,
          error: "Record contains NUL character (\\0)",
        };
        continue;
      }
      const decoded = validateUtf8Chunk(buf);
      if (decoded === null) {
        rowNumber++;
        yield {
          rowNumber,
          raw: null,
          data: null,
          error: "Record contains invalid UTF-8 bytes",
        };
        continue;
      }
      let line = decoded;
      if (isFirst) {
        line = line.replace(/^\uFEFF/, "");
        isFirst = false;
      }
      if (line.trim() === "") continue;
      rowNumber++;

      try {
        const parsed = JSON.parse(line);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          yield {
            rowNumber,
            raw: parsed,
            data: null,
            error: "Expected a JSON object on this line",
          };
        } else {
          yield {
            rowNumber,
            raw: parsed,
            data: parsed as Record<string, unknown>,
          };
        }
      } catch (err) {
        yield {
          rowNumber,
          raw: line.slice(0, 512),
          data: null,
          error: `JSON parse error: ${err instanceof Error ? err.message : "Invalid JSON"}`,
        };
      }
    }
    return;
  }

  if (fmt === "csv") {
    let rowNumber = 1; // Header is row 1
    const fileStream = fs.createReadStream(filePath);
    const parser = fileStream.pipe(
      csvParse({
        columns: (header: string[]) =>
          header.map((h) => h.replace(/^\uFEFF/, "").trim()),
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        max_record_size: MAX_RECORD_BYTES,
      })
    );

    for await (const record of parser) {
      rowNumber++;
      const obj = record as Record<string, unknown>;
      const rawJson = JSON.stringify(obj);
      if (Buffer.byteLength(rawJson, "utf8") > MAX_RECORD_BYTES) {
        yield {
          rowNumber,
          raw: rawJson.slice(0, 256),
          data: null,
          error: "Record exceeds 1 MB limit",
        };
        continue;
      }
      const badChar = containsNulOrInvalidUtf8(rawJson);
      if (badChar) {
        yield { rowNumber, raw: null, data: null, error: badChar };
        continue;
      }
      yield {
        rowNumber,
        raw: obj,
        data: normalizeTabularRow(obj),
      };
    }
    return;
  }

  if (fmt === "json") {
    let rowNumber = 0;
    const stream = fs
      .createReadStream(filePath)
      .pipe(jsonParser.asStream())
      .pipe(streamArray.asStream());

    for await (const chunk of stream) {
      rowNumber++;
      const value = (chunk as { value: unknown }).value;
      const serialized = JSON.stringify(value);
      if (serialized && Buffer.byteLength(serialized, "utf8") > MAX_RECORD_BYTES) {
        yield {
          rowNumber,
          raw: serialized.slice(0, 256),
          data: null,
          error: "Record exceeds 1 MB limit",
        };
        continue;
      }
      if (serialized && serialized.includes("\u0000")) {
        yield {
          rowNumber,
          raw: null,
          data: null,
          error: "Record contains NUL character (\\0)",
        };
        continue;
      }
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        yield {
          rowNumber,
          raw: value,
          data: null,
          error: "Expected a JSON object",
        };
        continue;
      }
      yield {
        rowNumber,
        raw: value,
        data: value as Record<string, unknown>,
      };
    }
    return;
  }

  if (fmt === "xlsx") {
    const buffer = await fsp.readFile(filePath);
    const rows = parseXlsxBuffer(buffer, maxXlsxRows);
    for (const r of rows) {
      const serialized = JSON.stringify(r.data);
      const badChar = containsNulOrInvalidUtf8(serialized);
      if (badChar) {
        yield { rowNumber: r.rowNumber, raw: null, data: null, error: badChar };
        continue;
      }
      yield {
        rowNumber: r.rowNumber,
        raw: r.data,
        data: r.data,
      };
    }
    return;
  }

  throw new Error(`Unsupported import format: ${format}`);
}
