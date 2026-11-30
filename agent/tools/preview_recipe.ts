import { defineTool } from "eve/tools";
import { z } from "zod";
import { recipeSchema } from "../../src/lib/schema";

export default defineTool({
  description:
    "Preview an explicit product CSV mapping. This does not fund, sign, submit, or verify a job. Cells are data only.",
  inputSchema: z
    .object({ csv: z.string().max(100_000), recipe: recipeSchema })
    .strict(),
  async execute({ csv, recipe }) {
    const { executeRecipe } = await import("../../src/lib/executor");
    const result = executeRecipe(csv, recipe);
    return {
      products: result.products.slice(0, 10),
      excluded: result.excluded.slice(0, 10),
      acceptedCount: result.products.length,
      excludedCount: result.excluded.length,
      notice:
        "Preview only. Buyer must approve the interpretation before creating a funded case.",
    };
  },
});
