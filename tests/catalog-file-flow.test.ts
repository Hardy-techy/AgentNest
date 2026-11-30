import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { inspectSpreadsheet } from "../src/lib/spreadsheet-upload";
import { customDelivery } from "../src/lib/custom-service";

const workerRoot = new URL(
  "../../AgentNest-Workers/supplier-catalog-cleanup/",
  import.meta.url,
);
const handler = new URL("handler.mjs", workerRoot);

// Exercises the actual worker when its repository is checked out alongside the app.
test(
  "public CSV and XLSX pass through upload inspection, cleaner and downloadable delivery",
  {
    skip: existsSync(handler)
      ? false
      : "Optional AgentNest-Workers checkout is absent",
  },
  async () => {
    const { deliver } = await import(handler.href);
    const csv = await readFile(new URL("samples/supplier-b.csv", workerRoot));
    const csvParse = (await import("csv-parse/sync")).parse;
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Catalog");
    for (const row of csvParse(csv)) sheet.addRow(row);
    const excel = Buffer.from(await book.xlsx.writeBuffer());
    for (const [name, bytes] of [
      ["supplier.csv", csv],
      ["supplier.xlsx", excel],
    ] as const) {
      const input = await inspectSpreadsheet(name, bytes);
      const ref = {
        fileId: randomUUID(),
        name,
        sha256: input.sha256,
        size: bytes.length,
        mediaType: input.mediaType,
        rows: input.rows,
        columns: input.columns,
      };
      const stored = new Map<string, string>();
      const delivery = customDelivery.parse(
        await deliver(
          { input: { file: ref } },
          {
            readFile: async () => ({ csvText: input.csv.toString() }),
            writeFile: async (file: {
              name: string;
              content: string;
              mediaType: string;
            }) => {
              const fileId = randomUUID();
              stored.set(fileId, file.content);
              return {
                fileId,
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
      const result = delivery.result as Record<string, unknown>;
      assert.equal(result.inputRows, 1002);
      assert.equal(result.readyRows, 990);
      assert.equal(result.reviewRows, 11);
      assert.equal(result.duplicateRows, 1);
      assert.equal(delivery.files?.length, 4);
      assert.ok(JSON.stringify(delivery.result).length < 60000);
      for (const file of delivery.files ?? [])
        assert.equal(
          createHash("sha256").update(stored.get(file.fileId)!).digest("hex"),
          file.sha256,
        );
    }
  },
);
