import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import { inspectSpreadsheet } from "../src/lib/spreadsheet-upload";
import { customDelivery } from "../src/lib/custom-service";

const workerRoot = new URL(
  "../../AgentNest-Workers/supplier-catalog-cleanup/",
  import.meta.url,
);
const { deliver } = await import(new URL("handler.mjs", workerRoot).href);
const { renderReport } = await import(new URL("report.mjs", workerRoot).href);
const source = await readFile(
  "../AgentNest-Workers/supplier-catalog-cleanup/samples/products-new-source.csv",
);
const original = parse(source, { columns: true }) as Record<string, string>[];
assert.equal(original.length, 97);
const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet("Catalog");
for (const row of parse(source)) sheet.addRow(row);
const excel = Buffer.from(await book.xlsx.writeBuffer());
const dir =
  "../AgentNest-Workers/supplier-catalog-cleanup/outputs/new-catalog-verified";
await mkdir(dir, { recursive: true });
await writeFile(
  "../AgentNest-Workers/supplier-catalog-cleanup/samples/products-new-source.xlsx",
  excel,
);
const outcomes = [];
for (const [name, bytes] of [
  ["products-new-source.csv", source],
  ["products-new-source.xlsx", excel],
] as const) {
  const inspected = await inspectSpreadsheet(name, bytes);
  const stored = new Map<string, { name: string; content: string }>();
  const input = {
    file: {
      fileId: randomUUID(),
      name,
      sha256: inspected.sha256,
      size: bytes.length,
      mediaType: inspected.mediaType,
      rows: inspected.rows,
      columns: inspected.columns,
    },
    defaultCurrency: "USD",
  };
  const delivery = customDelivery.parse(
    await deliver(
      { input },
      {
        readFile: async () => ({ csvText: inspected.csv.toString() }),
        writeFile: async (file: {
          name: string;
          content: string;
          mediaType: string;
        }) => {
          const id = randomUUID();
          stored.set(id, file);
          return {
            fileId: id,
            name: file.name,
            mediaType: file.mediaType,
            sha256: createHash("sha256").update(file.content).digest("hex"),
            size: Buffer.byteLength(file.content),
            rows: 0,
            columns: 0,
          };
        },
      },
    ),
  );
  const result = delivery.result as Record<string, any>;
  assert.equal(result.inputRows, 97);
  assert.equal(result.readyRows, 83);
  assert.equal(result.reviewRows, 14);
  assert.equal(result.duplicateRows, 0);
  const files = Object.fromEntries(
    [...stored.values()].map((f) => [f.name, f.content]),
  );
  const clean = parse(files["catalog.csv"], { columns: true }) as Record<
    string,
    string
  >[];
  const review = parse(files["review.csv"], { columns: true }) as Record<
    string,
    string
  >[];
  const ledger = JSON.parse(files["row-ledger.json"]);
  assert.equal(new Set(ledger.map((r: any) => r.sourceRecord)).size, 97);
  assert.equal(clean.length + review.length, 97);
  const mouse = clean.find((r) => r.sku === "WM-042");
  assert.ok(mouse);
  assert.equal(mouse.price, "29.99");
  const sourceMouse = original.find((r) => r.sku === "WM-042");
  assert.ok(sourceMouse);
  assert.equal(mouse.description, sourceMouse.description);
  assert.equal(mouse.weight_kg, "0.12");
  assert.equal(
    clean.some((r: any) =>
      ["RS-001", "BS-021", "SQL-001", "XS-001"].includes(r.sku),
    ),
    false,
  );
  assert.equal(
    review.filter((r: any) => ["RS-001", "BS-021"].includes(r.sku)).length,
    5,
  );
  for (const ref of delivery.files ?? [])
    assert.equal(
      createHash("sha256")
        .update(stored.get(ref.fileId)!.content)
        .digest("hex"),
      ref.sha256,
    );
  for (const [filename, content] of Object.entries(files))
    await writeFile(`${dir}/${filename}`, content);
  await writeFile(`${dir}/report.json`, JSON.stringify(result, null, 2));
  await writeFile(
    `${dir}/report.html`,
    renderReport({ summary: result, files }),
  );
  outcomes.push({
    format: name.endsWith("xlsx") ? "Excel" : "CSV",
    inputRows: 97,
    readyRows: clean.length,
    reviewRows: review.length,
    outputFiles: stored.size,
    independentChecks: "passed",
  });
}
await writeFile(`${dir}/verification.json`, JSON.stringify(outcomes, null, 2));
console.log(JSON.stringify(outcomes, null, 2));
