import { test } from "node:test";
import assert from "node:assert/strict";
import { executeRecipe } from "../src/lib/executor";
import { verifyDelivery } from "../src/lib/verifier";
import { hashObject, hashText } from "../src/lib/hash";
import { DEFAULT_RECIPE, SAMPLE_CSV, recipeSchema } from "../src/lib/schema";
import { priceInCents, readCsv, toCsv } from "../src/lib/csv";
import { generateDelivery } from "../src/lib/gemini";

test("catalog normalization sends only mapped columns to the model", async (t) => {
  const previous = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "synthetic-test-credential";
  t.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  const input =
    "SKU,Product name,Unit price,Internal notes\nA1,Canvas bag,12.50,private-column-marker";
  const delivery = executeRecipe(input, DEFAULT_RECIPE);
  const request = t.mock.fn<typeof fetch>(async (url, init) => {
    assert.equal(
      new URL(String(url)).origin,
      "https://generativelanguage.googleapis.com",
    );
    assert.equal(
      new Headers(init?.headers).get("x-goog-api-key"),
      "synthetic-test-credential",
    );
    const payload = String(init?.body);
    assert.doesNotMatch(
      payload,
      /private-column-marker|Internal notes|synthetic-test-credential/,
    );
    assert.deepEqual(
      JSON.parse(JSON.parse(payload).contents[0].parts[0].text),
      [{ sourceRow: 1, id: "A1", name: "Canvas bag", price: "12.50" }],
    );
    return Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify(delivery) }] },
        },
      ],
    });
  });

  const result = await generateDelivery(input, DEFAULT_RECIPE, request);
  assert.deepEqual(result.delivery, delivery);
  assert.equal(request.mock.callCount(), 1);
});

function fixture(provider: "atlas" | "faulty" = "atlas") {
  const input = SAMPLE_CSV;
  const recipe = DEFAULT_RECIPE;
  const inputHash = hashText(input);
  const specHash = hashObject({ inputHash, recipe });
  const delivery = executeRecipe(input, recipe, provider);
  return {
    input,
    recipe,
    inputHash,
    specHash,
    delivery,
    deliveryHash: hashObject(delivery),
  };
}

test("reference verifier accepts a correct delivery and accounts for every row", () => {
  const args = fixture();
  const report = verifyDelivery(args);
  assert.equal(report.passed, true);
  assert.equal(args.delivery.products.length, 4);
  assert.equal(args.delivery.excluded.length, 3);
  assert.equal(args.delivery.products[3].name, "Canvas tote, natural");
});
test("a self-consistent corrupted delivery fails independent reproduction", () => {
  const report = verifyDelivery(fixture("faulty"));
  assert.equal(report.checks.find((c) => c.id === "delivery")!.passed, true);
  assert.equal(report.checks.find((c) => c.id === "values")!.passed, false);
  assert.equal(report.passed, false);
});
test("tampering after submission fails delivery commitment", () => {
  const args = fixture();
  args.delivery.products[0].price = "0.01";
  assert.equal(
    verifyDelivery(args).checks.find((c) => c.id === "delivery")!.passed,
    false,
  );
});
test("changed rules or file bytes cannot reuse prior commitments", () => {
  const args = fixture();
  assert.equal(
    verifyDelivery({ ...args, input: `${args.input}\n` }).checks.find(
      (c) => c.id === "input",
    )!.passed,
    false,
  );
  assert.equal(
    verifyDelivery({
      ...args,
      recipe: { ...args.recipe, decimal: "comma" },
    }).checks.find((c) => c.id === "spec")!.passed,
    false,
  );
});
test("silent omission and duplicate row references fail coverage", () => {
  const args = fixture();
  args.delivery.products.pop();
  assert.equal(
    verifyDelivery({
      ...args,
      deliveryHash: hashObject(args.delivery),
    }).checks.find((c) => c.id === "coverage")!.passed,
    false,
  );
  const again = fixture();
  again.delivery.products[1].sourceRow = 1;
  assert.equal(
    verifyDelivery(again).checks.find((c) => c.id === "coverage")!.passed,
    false,
  );
});
test("invalid earlier duplicates do not suppress a later valid product", () => {
  const input =
    "SKU,Product name,Unit price\nx,First,bad\nx,Valid,2.50\nx,Third,3.00";
  const delivery = executeRecipe(input, DEFAULT_RECIPE);
  assert.equal(delivery.products[0].sourceRow, 2);
  assert.equal(delivery.excluded.length, 2);
  assert.equal(
    verifyDelivery({
      input,
      recipe: DEFAULT_RECIPE,
      inputHash: hashText(input),
      specHash: hashObject({
        inputHash: hashText(input),
        recipe: DEFAULT_RECIPE,
      }),
      delivery,
      deliveryHash: hashObject(delivery),
    }).passed,
    true,
  );
});
test("decimal parsing is exact, explicit and consistent across implementations", () => {
  for (let i = 0; i < 200; i++) {
    const raw = `${i}.${String((i * 17) % 100).padStart(2, "0")}`;
    assert.equal(priceInCents(raw, "dot"), BigInt(i * 100 + ((i * 17) % 100)));
    const input = `SKU,Product name,Unit price\nx,Item,${raw}`;
    const delivery = executeRecipe(input, DEFAULT_RECIPE);
    assert.equal(
      verifyDelivery({
        input,
        recipe: DEFAULT_RECIPE,
        inputHash: hashText(input),
        specHash: hashObject({
          inputHash: hashText(input),
          recipe: DEFAULT_RECIPE,
        }),
        delivery,
        deliveryHash: hashObject(delivery),
      }).passed,
      true,
    );
  }
  for (const bad of [
    "1e3",
    "-1",
    "NaN",
    "Infinity",
    "1.234",
    "$12.50",
    ".50",
    "1,234.50",
    "1.",
  ])
    assert.equal(priceInCents(bad, "dot"), null);
  const recipe = { ...DEFAULT_RECIPE, decimal: "comma" as const };
  const input = 'SKU,Product name,Unit price\nx,Item,"12,50"';
  const delivery = executeRecipe(input, recipe);
  assert.equal(delivery.products[0].price, "12.50");
  assert.equal(
    verifyDelivery({
      input,
      recipe,
      inputHash: hashText(input),
      specHash: hashObject({ inputHash: hashText(input), recipe }),
      delivery,
      deliveryHash: hashObject(delivery),
    }).passed,
    true,
  );
});
test("schema and CSV boundaries reject ambiguous or oversized input", () => {
  assert.throws(() => readCsv("SKU,SKU\nx,y"), /unique/);
  assert.throws(() => readCsv("a,b\none"), /parsed/);
  assert.throws(() => readCsv("a\n" + "x\n".repeat(5001)), /5,000/);
  assert.throws(() => readCsv("x".repeat(2_097_153)), /2 MB/);
  assert.equal(
    recipeSchema.safeParse({ ...DEFAULT_RECIPE, nameColumn: "SKU" }).success,
    false,
  );
});
test("canonical hashes ignore object insertion order; exports neutralize formulas", () => {
  assert.equal(hashObject({ b: 2, a: 1 }), hashObject({ a: 1, b: 2 }));
  assert.notEqual(hashText("a\r\nb"), hashText("a\nb"));
  assert.match(toCsv(["name"], [["=HYPERLINK(x)"]]), /'=HYPERLINK/);
});
