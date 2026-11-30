import { formatCents, priceInCents, readCsv, validateColumns } from "./csv";
import type { Delivery, ProviderId, Recipe } from "./schema";

/** Scripted local provider. This does not call an AI model. */
export function executeRecipe(
  input: string,
  recipe: Recipe,
  provider: ProviderId = "atlas",
): Delivery {
  const { headers, rows } = readCsv(input);
  validateColumns(headers, [
    recipe.idColumn,
    recipe.nameColumn,
    recipe.priceColumn,
  ]);
  const seen = new Set<string>();
  const delivery: Delivery = { products: [], excluded: [] };
  rows.forEach((row, i) => {
    const sourceRow = i + 1;
    const id = row[recipe.idColumn].trim();
    const name = row[recipe.nameColumn].trim();
    const cents = priceInCents(row[recipe.priceColumn], recipe.decimal);
    const reason = !id
      ? "Missing product ID"
      : !name
        ? "Missing product name"
        : cents === null
          ? "Invalid non-negative price"
          : seen.has(id)
            ? "Duplicate product ID; first valid row kept"
            : null;
    if (reason) delivery.excluded.push({ sourceRow, reason });
    else {
      seen.add(id);
      delivery.products.push({
        sourceRow,
        id,
        name,
        price: formatCents(cents!),
      });
    }
  });
  if (provider === "faulty" && delivery.products.length)
    delivery.products[0].price = "999.99";
  return delivery;
}
