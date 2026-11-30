import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import yauzl from "yauzl";
import { parse } from "csv-parse/sync";
import { MAX_UPLOAD_BYTES } from "./file-reference";

const fail = (message: string): never => {
  throw new Error(message);
};
export const fileHash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const formula = (text: string) =>
  /^[\s\u0000-\u001f]*[=+@-]/u.test(text) &&
  !/^-\d+(?:\.\d+)?$/.test(text.trim());
const csv = (rows: string[][]) =>
  rows
    .map((row) => row.map((v) => `"${v.replaceAll('"', '""')}"`).join(","))
    .join("\r\n") + "\r\n";

async function inspectZip(bytes: Buffer) {
  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(
      bytes,
      { lazyEntries: true, validateEntrySizes: true },
      (error, zip) => {
        if (error || !zip)
          return reject(new Error("The Excel file is not a valid workbook."));
        let entries = 0,
          total = 0,
          finished = false;
        const abort = (message: string) => {
          if (!finished) {
            finished = true;
            zip.close();
            reject(new Error(message));
          }
        };
        zip.on("error", () => abort("The workbook archive is damaged."));
        zip.on("end", () => {
          if (!finished) {
            finished = true;
            resolve();
          }
        });
        zip.on("entry", (entry) => {
          entries++;
          total += entry.uncompressedSize;
          if (
            entries > 150 ||
            total > 8_000_000 ||
            entry.uncompressedSize > 4_000_000 ||
            (entry.uncompressedSize > 100000 &&
              entry.uncompressedSize / Math.max(entry.compressedSize, 1) > 100)
          )
            return abort(
              "Workbook compression or contents exceed the safety limits.",
            );
          if (entry.generalPurposeBitFlag & 1)
            return abort("Password-protected workbooks are unsupported.");
          if (
            /(^\/|\.\.|\\|vbaProject|externalLinks|embeddings|activeX)/i.test(
              entry.fileName,
            )
          )
            return abort(
              "Macros, embedded objects and external workbook links are unsupported.",
            );
          if (entry.fileName.endsWith("/")) return zip.readEntry();
          zip.openReadStream(entry, (err, stream) => {
            if (err || !stream)
              return abort("The workbook cannot be read safely.");
            const chunks: Buffer[] = [];
            let count = 0;
            stream.on("data", (chunk) => {
              count += chunk.length;
              if (count > entry.uncompressedSize || count > 4_000_000) {
                stream.destroy();
                abort("Workbook contents exceed the safety limits.");
              } else chunks.push(chunk);
            });
            stream.on("error", () => abort("The workbook archive is damaged."));
            stream.on("end", () => {
              if (finished) return;
              const text = Buffer.concat(chunks).toString("utf8");
              if (
                /\.xml$|\.rels$/i.test(entry.fileName) &&
                (/<!DOCTYPE|<!ENTITY/i.test(text) ||
                  /TargetMode\s*=\s*["']External/i.test(text))
              )
                return abort(
                  "External references and XML entities are unsupported.",
                );
              if (
                /^xl\/worksheets\/.*\.xml$/i.test(entry.fileName) &&
                /<(?:\w+:)?f(?:\s|>)/.test(text)
              )
                return abort(
                  "Replace workbook formulas with values before uploading.",
                );
              zip.readEntry();
            });
          });
        });
        zip.readEntry();
      },
    );
  });
}

export async function inspectSpreadsheet(name: string, bytes: Buffer) {
  if (name.length > 120) fail("Filename must be at most 120 characters.");
  if (!bytes.length || bytes.length > MAX_UPLOAD_BYTES)
    fail("Upload one file up to 1 MB.");
  if (!/^[^\x00-\x1f/\\]{1,120}\.(csv|xlsx)$/i.test(name))
    fail("Choose a CSV or .xlsx file with a simple filename.");
  let rows: string[][];
  let mediaType:
    | "text/csv"
    | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (/\.csv$/i.test(name)) {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) fail("CSV must contain UTF-8 text.");
    rows = parse(text, {
      bom: true,
      max_record_size: 65536,
      skip_empty_lines: false,
    });
    mediaType = "text/csv";
  } else {
    await inspectZip(bytes);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes as never);
    if (book.worksheets.length !== 1 || book.worksheets[0].state !== "visible")
      fail("Use one visible worksheet per file.");
    const sheet = book.worksheets[0];
    if (sheet.rowCount > 10001 || sheet.columnCount > 40)
      fail("Files are limited to 10,000 data rows and 40 columns.");
    rows = [];
    for (let r = 1; r <= sheet.rowCount; r++) {
      const row: string[] = [];
      if (sheet.getRow(r).hidden)
        fail("Unhide worksheet rows before uploading.");
      for (let c = 1; c <= sheet.columnCount; c++) {
        if (sheet.getColumn(c).hidden)
          fail("Unhide worksheet columns before uploading.");
        const cell = sheet.getCell(r, c);
        const v = cell.value;
        if (cell.isMerged) fail("Unmerge worksheet cells before uploading.");
        if (v == null) row.push("");
        else if (v instanceof Date) row.push(v.toISOString().slice(0, 10));
        else if (typeof v === "number") {
          if (!Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER)
            fail(
              "Workbook contains numbers that cannot be read precisely; store identifiers as text.",
            );
          row.push(
            Number.isInteger(v) && /^0{2,20}$/.test(cell.numFmt)
              ? String(v).padStart(cell.numFmt.length, "0")
              : String(v),
          );
        } else if (typeof v === "string" || typeof v === "boolean")
          row.push(String(v));
        else if ("richText" in v)
          row.push(v.richText.map((t) => t.text).join(""));
        else
          fail(
            "Workbook formulas, links and error cells are unsupported. Upload values only.",
          );
      }
      rows.push(row);
    }
    mediaType =
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (
    rows.length < 2 ||
    rows.length > 10001 ||
    !rows[0].length ||
    rows[0].length > 40
  )
    fail(
      "Use a header row followed by 1–10,000 data rows, with at most 40 columns.",
    );
  const headers = rows[0].map((v) => v.trim().toLowerCase());
  if (headers.some((v) => !v) || new Set(headers).size !== headers.length)
    fail("Every column needs a unique, nonempty heading.");
  for (const row of rows) {
    if (row.length !== headers.length)
      fail("Rows must match the header width.");
    for (const value of row)
      if (value.length > 4096 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))
        fail("A cell exceeds the text safety limits.");
    if (row.some(formula))
      fail("Replace formula-leading cells with plain values before uploading.");
  }
  const canonical = Buffer.from(csv(rows), "utf8");
  if (canonical.length > 2_000_000)
    fail("Expanded worksheet exceeds the 2 MB processing limit.");
  return {
    name,
    mediaType,
    size: bytes.length,
    sha256: fileHash(bytes),
    rows: rows.length - 1,
    columns: headers.length,
    csv: canonical,
    headers: rows[0],
  };
}
