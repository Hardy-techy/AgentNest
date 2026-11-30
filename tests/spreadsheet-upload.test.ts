import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { inspectSpreadsheet } from "../src/lib/spreadsheet-upload";
import {
  customDefinition,
  customDelivery,
  customFieldIssues,
} from "../src/lib/custom-service";

async function workbook(
  edit: (book: ExcelJS.Workbook, sheet: ExcelJS.Worksheet) => void = () => {},
) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Catalog");
  sheet.addRow(["sku", "product_name", "price", "currency", "stock"]);
  sheet.addRow(["00001", "Cable", 12.5, "USD", 3]);
  edit(book, sheet);
  return Buffer.from(await book.xlsx.writeBuffer());
}

test("rejects compressed expansion, XML entities and active workbook content", async () => {
  const bomb = new JSZip();
  bomb.file("xl/worksheets/sheet1.xml", "x".repeat(500000));
  await assert.rejects(
    inspectSpreadsheet(
      "x.xlsx",
      await bomb.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
    ),
    /compression/,
  );
  for (const [name, content, reason] of [
    ["xl/vbaProject.bin", "macro", /Macros/],
    [
      "xl/worksheets/sheet1.xml",
      '<!DOCTYPE sheet [<!ENTITY x "value">]><sheet/>',
      /entities/,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      '<Relationship TargetMode="External" Target="https://example.invalid"/>',
      /External references/,
    ],
  ] as const) {
    const archive = new JSZip();
    archive.file(name, content);
    await assert.rejects(
      inspectSpreadsheet(
        "x.xlsx",
        await archive.generateAsync({ type: "nodebuffer" }),
      ),
      reason,
    );
  }
});
test("large CSV validates without dropping source rows", async () => {
  const bytes = Buffer.from(
    [
      "sku,product_name,price,currency,stock,description,supplier",
      ...Array.from(
        { length: 1002 },
        (_, index) =>
          `SKU-${index},Product ${index},12.50,USD,3,Sample item,Supplier A`,
      ),
    ].join("\n"),
  );
  const file = await inspectSpreadsheet("supplier.csv", bytes);
  assert.equal(file.rows, 1002);
  assert.equal(file.columns, 7);
  assert.equal(file.sha256.length, 64);
});
test("XLSX input preserves text SKUs and explicit leading-zero number formats", async () => {
  const file = await inspectSpreadsheet(
    "catalog.xlsx",
    await workbook((_, s) => {
      s.getCell("A3").value = 2;
      s.getCell("A3").numFmt = "00000";
      s.getCell("B3").value = "Mouse";
      s.getCell("C3").value = 20;
      s.getCell("D3").value = "USD";
      s.getCell("E3").value = 2;
    }),
  );
  assert.ok(file.csv.toString().includes('"00001"'));
  assert.ok(file.csv.toString().includes('"00002"'));
  assert.equal(file.rows, 2);
});
test("rejects oversized, disguised, malformed and unsupported uploads", async () => {
  await assert.rejects(
    inspectSpreadsheet("x.csv", Buffer.alloc(1000001)),
    /1 MB/,
  );
  await assert.rejects(inspectSpreadsheet("x.xlsm", Buffer.from("abc")), /CSV/);
  await assert.rejects(
    inspectSpreadsheet("x.xlsx", Buffer.from("not a zip")),
    /valid workbook/,
  );
  await assert.rejects(
    inspectSpreadsheet("../x.csv", Buffer.from("a\nx")),
    /filename/,
  );
  await assert.rejects(
    inspectSpreadsheet("x.csv", Buffer.from([255, 255])),
    /encoded/,
  );
  await assert.rejects(
    inspectSpreadsheet("x.csv", Buffer.from("a,a\nx,y")),
    /unique/,
  );
});
test("rejects formulas, multiple sheets, hidden content and merged cells", async () => {
  await assert.rejects(
    inspectSpreadsheet(
      "x.xlsx",
      await workbook((_, s) => {
        s.getCell("C2").value = { formula: "1+1", result: 2 };
      }),
    ),
    /formulas/,
  );
  await assert.rejects(
    inspectSpreadsheet(
      "x.xlsx",
      await workbook((b) => {
        b.addWorksheet("Other");
      }),
    ),
    /one visible/,
  );
  await assert.rejects(
    inspectSpreadsheet(
      "x.xlsx",
      await workbook((_, s) => {
        s.getRow(2).hidden = true;
      }),
    ),
    /Unhide/,
  );
  await assert.rejects(
    inspectSpreadsheet(
      "x.xlsx",
      await workbook((_, s) => {
        s.mergeCells("A2:B2");
      }),
    ),
    /Unmerge/,
  );
  for (const value of ["=SUM(1)", " +SUM(1)", "@SUM(1)", "-SUM(1)"])
    await assert.rejects(
      inspectSpreadsheet("x.csv", Buffer.from(`sku,name\na,${value}`)),
      /formula/,
    );
});
test("declared file fields require validated references and remain compatible with old fields", () => {
  const definition = {
    priceQie: "0.1",
    deliveryMinutes: 5,
    inputFields: [
      { name: "file", type: "file", required: true, description: "Catalog" },
    ],
    outputFields: [],
  };
  const parsed = customDefinition.parse(definition);
  assert.equal(
    customFieldIssues(parsed.inputFields, { file: "file:///local" }).length,
    1,
  );
  assert.equal(
    customFieldIssues(
      [{ name: "address", type: "string", required: true, description: "" }],
      { address: "0x123" },
    ).length,
    0,
  );
  assert.equal(
    customDelivery.parse({
      kind: "custom",
      result: { analysis: "Legacy JSON delivery" },
    }).files,
    undefined,
  );
});
