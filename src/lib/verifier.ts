import { readCsv, validateColumns } from "./csv";
import { canonical, hashObject, hashText } from "./hash";
import {
  deliverySchema,
  type Check,
  type Delivery,
  type Recipe,
  type Report,
} from "./schema";

/** Independent reference implementation. Never invokes the provider executor. */
function reference(input: string, recipe: Recipe): Delivery {
  const { headers, rows } = readCsv(input);
  validateColumns(headers, [
    recipe.idColumn,
    recipe.nameColumn,
    recipe.priceColumn,
  ]);
  const result: Delivery = { products: [], excluded: [] };
  const acceptedIds: string[] = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const id = row[recipe.idColumn].trim();
    const name = row[recipe.nameColumn].trim();
    const raw = row[recipe.priceColumn].trim();
    const parts = raw.split(recipe.decimal === "dot" ? "." : ",");
    const validPrice =
      parts.length <= 2 &&
      /^\d{1,12}$/.test(parts[0]) &&
      (parts.length === 1 || /^\d{1,2}$/.test(parts[1]));
    let reason: string | undefined;
    if (!id) reason = "Missing product ID";
    else if (!name) reason = "Missing product name";
    else if (!validPrice) reason = "Invalid non-negative price";
    else if (acceptedIds.includes(id))
      reason = "Duplicate product ID; first valid row kept";
    if (reason) result.excluded.push({ sourceRow: index + 1, reason });
    else {
      acceptedIds.push(id);
      result.products.push({
        sourceRow: index + 1,
        id,
        name,
        price: `${BigInt(parts[0])}.${(parts[1] ?? "").padEnd(2, "0")}`,
      });
    }
  }
  return result;
}

export function verifyDelivery(args: {
  input: string;
  recipe: Recipe;
  inputHash: string;
  specHash: string;
  deliveryHash: string;
  delivery: Delivery;
}): Report {
  const { input, recipe, inputHash, specHash, deliveryHash, delivery } = args;
  const expected = reference(input, recipe);
  const rowCount = readCsv(input).rows.length;
  let valueDetail = `${expected.products.length} accepted products match the reference execution, including exact prices.`;
  if (canonical(delivery.products) !== canonical(expected.products)) {
    const mismatch = expected.products.find(
      (product, index) =>
        canonical(product) !== canonical(delivery.products[index]),
    );
    const actual = mismatch
      ? delivery.products.find(
          (product) => product.sourceRow === mismatch.sourceRow,
        )
      : undefined;
    if (mismatch && actual && mismatch.price !== actual.price)
      valueDetail = `Source row ${mismatch.sourceRow}: expected price ${mismatch.price}, received ${actual.price}.`;
    else if (mismatch)
      valueDetail = `Source row ${mismatch.sourceRow} is missing, changed, or out of the agreed order.`;
    else
      valueDetail =
        "The delivery includes unexpected products that the reference execution did not accept.";
  }
  const sourceRows = [...delivery.products, ...delivery.excluded].map(
    (row) => row.sourceRow,
  );
  const covered =
    sourceRows.length === rowCount &&
    new Set(sourceRows).size === rowCount &&
    sourceRows.every((n) => Number.isInteger(n) && n >= 1 && n <= rowCount);
  const checks: Check[] = [
    {
      id: "input",
      label: "Input commitment",
      passed: hashText(input) === inputHash,
      detail: "Uploaded bytes match the file committed before assignment.",
    },
    {
      id: "spec",
      label: "Agreed rules",
      passed: hashObject({ inputHash, recipe }) === specHash,
      detail: "Mapping, decimal policy and duplicate rules have not changed.",
    },
    {
      id: "delivery",
      label: "Delivery commitment",
      passed: hashObject(delivery) === deliveryHash,
      detail: "The inspected output matches the provider's submitted hash.",
    },
    {
      id: "schema",
      label: "Output schema",
      passed: deliverySchema.safeParse(delivery).success,
      detail: "Products and exclusions use the agreed field types.",
    },
    {
      id: "coverage",
      label: "Every source row accounted for",
      passed: covered,
      detail: `${sourceRows.length} row references for ${rowCount} input rows; each must appear exactly once.`,
    },
    {
      id: "values",
      label: "Values independently reproduced",
      passed: canonical(delivery.products) === canonical(expected.products),
      detail: valueDetail,
    },
    {
      id: "exclusions",
      label: "Rejections and duplicates explained",
      passed: canonical(delivery.excluded) === canonical(expected.excluded),
      detail: `${expected.excluded.length} excluded rows must have the exact agreed reason.`,
    },
  ];
  const body = {
    version: "reference-verifier/1",
    passed: checks.every((check) => check.passed),
    checks,
    inputHash,
    specHash,
    deliveryHash,
  };
  return {
    version: body.version,
    passed: body.passed,
    checks,
    reportHash: hashObject(body),
    verifiedAt: new Date().toISOString(),
  };
}
