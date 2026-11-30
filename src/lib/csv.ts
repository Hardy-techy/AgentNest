import { parse } from "csv-parse/browser/esm/sync";

export function readCsv(input: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  if (new TextEncoder().encode(input).byteLength > 2 * 1024 * 1024)
    throw new Error("CSV must be 2 MB or smaller.");
  if (input.includes("\0")) throw new Error("CSV cannot contain null bytes.");
  let matrix: string[][];
  try {
    matrix = parse(input, {
      bom: true,
      skip_empty_lines: true,
      max_record_size: 100_000,
    });
  } catch {
    throw new Error(
      "This CSV could not be parsed. Check quoting and the number of columns.",
    );
  }
  if (matrix.length < 2)
    throw new Error("Include a header and at least one data row.");
  if (matrix.length > 5001)
    throw new Error("This local version supports at most 5,000 data rows.");
  const headers = matrix[0].map((h) => h.trim());
  if (
    headers.length > 100 ||
    headers.some((h) => !h || h.length > 120) ||
    new Set(headers).size !== headers.length
  ) {
    throw new Error(
      "Use 100 or fewer unique, non-empty column names, each at most 120 characters.",
    );
  }
  return {
    headers,
    rows: matrix
      .slice(1)
      .map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i]]))),
  };
}

export function validateColumns(headers: string[], columns: string[]) {
  for (const column of columns)
    if (!headers.includes(column))
      throw new Error(`Column "${column}" is missing from the CSV.`);
}

export function priceInCents(
  raw: string,
  decimal: "dot" | "comma",
): bigint | null {
  const value = raw.trim();
  const expression =
    decimal === "dot"
      ? /^(\d{1,12})(?:\.(\d{1,2}))?$/
      : /^(\d{1,12})(?:,(\d{1,2}))?$/;
  const match = expression.exec(value);
  return match
    ? BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"))
    : null;
}

export function formatCents(value: bigint): string {
  return `${value / 100n}.${(value % 100n).toString().padStart(2, "0")}`;
}

export function toCsv(headers: string[], rows: string[][]): string {
  const quote = (value: string) => {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return [headers, ...rows].map((row) => row.map(quote).join(",")).join("\r\n");
}
