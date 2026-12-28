import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import fsp from "node:fs/promises";
import {
  csvCell,
  escapeCsvFormula,
  generateTemplateBuffer,
  parseImportBuffer,
} from "@/server/import-parser";
import {
  computeFileSha256,
  streamImportRecords,
} from "@/server/import-stream";

describe("import parser and templates", () => {
  it("round-trips generated JSON and XLSX templates for all entities", () => {
    for (const entity of ["BRAND", "CATEGORY", "PRODUCT"] as const) {
      const jsonTpl = generateTemplateBuffer(entity, "json");
      const parsedJson = parseImportBuffer(
        jsonTpl.fileName,
        jsonTpl.buffer,
        100
      );
      expect(parsedJson.format).toBe("json");
      expect(parsedJson.rows.length).toBeGreaterThan(0);

      const xlsxTpl = generateTemplateBuffer(entity, "xlsx");
      const parsedXlsx = parseImportBuffer(
        xlsxTpl.fileName,
        xlsxTpl.buffer,
        100
      );
      expect(parsedXlsx.format).toBe("xlsx");
      expect(parsedXlsx.rows.length).toBeGreaterThan(0);
      expect(parsedXlsx.rows[0]?.rowNumber).toBe(2);

      const csvTpl = generateTemplateBuffer(entity, "csv");
      expect(csvTpl.buffer.toString("utf8").length).toBeGreaterThan(0);

      const ndjsonTpl = generateTemplateBuffer(entity, "ndjson");
      expect(ndjsonTpl.buffer.toString("utf8").length).toBeGreaterThan(0);
    }
  });

  it("escapes CSV formula injection prefixes", () => {
    expect(escapeCsvFormula("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(escapeCsvFormula("+123")).toBe("'+123");
    expect(escapeCsvFormula("@cmd")).toBe("'@cmd");
    expect(csvCell("=1+1")).toBe("'=1+1");
  });

  it("streams NDJSON preserving U+2028 inside strings and rejects NUL bytes", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "cat-stream-"));
    try {
      const file = path.join(tmpDir, "test.ndjson");
      const line1 = JSON.stringify({
        name: "Brand\u2028LineSep",
        slug: "brand-u2028",
      });
      const line2 = '{"name":"bad\u0000nul","slug":"bad"}';
      await fsp.writeFile(file, `${line1}\n${line2}\n`, "utf8");

      const records = [];
      for await (const rec of streamImportRecords(file, "ndjson")) {
        records.push(rec);
      }

      expect(records.length).toBe(2);
      expect(records[0]?.error).toBeUndefined();
      expect(records[0]?.data?.name).toBe("Brand\u2028LineSep");
      expect(records[1]?.error).toMatch(/NUL/i);

      const sha = await computeFileSha256(file);
      expect(sha).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("streams CSV and JSON array templates", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "cat-stream2-"));
    try {
      const csvTpl = generateTemplateBuffer("PRODUCT", "csv");
      const csvPath = path.join(tmpDir, csvTpl.fileName);
      await fsp.writeFile(csvPath, csvTpl.buffer);
      const csvRows = [];
      for await (const rec of streamImportRecords(csvPath, "csv")) {
        csvRows.push(rec);
      }
      expect(csvRows.length).toBe(1);
      expect(csvRows[0]?.data?.crossReferences).toEqual(["ALT-8473F", "GE-8473F"]);
      expect(csvRows[0]?.data?.categories).toEqual(["lm2500"]);

      const jsonTpl = generateTemplateBuffer("PRODUCT", "json");
      const jsonPath = path.join(tmpDir, jsonTpl.fileName);
      await fsp.writeFile(jsonPath, jsonTpl.buffer);
      const jsonRows = [];
      for await (const rec of streamImportRecords(jsonPath, "json")) {
        jsonRows.push(rec);
      }
      expect(jsonRows.length).toBe(1);
      expect(jsonRows[0]?.data?.partNumber).toBe("HOT-8473F");
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("parses pipe-delimited arrays and JSON specifications in XLSX", () => {
    const tpl = generateTemplateBuffer("PRODUCT", "xlsx");
    const parsed = parseImportBuffer(tpl.fileName, tpl.buffer, 10);
    const first = parsed.rows[0]!.data;
    expect(first.crossReferences).toEqual(["ALT-8473F", "GE-8473F"]);
    expect(first.tags).toEqual(["turbine", "blade", "lm2500"]);
    expect(first.categories).toEqual(["lm2500"]);
    expect(first.specifications).toEqual({
      Material: "Nickel Superalloy",
      Stage: "1st",
    });
  });

  it("rejects spoofed xlsx files and non-array JSON", () => {
    expect(() =>
      parseImportBuffer("fake.xlsx", Buffer.from("not a zip"), 10)
    ).toThrow(/valid .xlsx/i);

    expect(() =>
      parseImportBuffer("bad.json", Buffer.from('{"a": 1}'), 10)
    ).toThrow(/top-level array/i);

    expect(() =>
      parseImportBuffer("notes.txt", Buffer.from("hello"), 10)
    ).toThrow(/Only .ndjson/i);
  });
});
