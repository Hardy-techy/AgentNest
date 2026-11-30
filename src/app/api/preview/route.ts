import { z } from "zod";
import { recipeSchema } from "@/lib/schema";
import { executeRecipe } from "@/lib/executor";
import { errorResponse, privateJson, readJsonBody } from "@/lib/http";
import { authorizeExecution } from "@/lib/authorize-execution";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    await authorizeExecution(request);
    const { input, recipe } = z
      .object({ input: z.string().max(2_097_152), recipe: recipeSchema })
      .strict()
      .parse(await readJsonBody(request));
    const result = executeRecipe(input, recipe);
    return privateJson({
      products: result.products.slice(0, 8),
      acceptedCount: result.products.length,
      excluded: result.excluded.slice(0, 8),
      excludedCount: result.excluded.length,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
