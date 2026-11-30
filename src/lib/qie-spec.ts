import { hashObject, hashText } from "./hash";
import { z } from "zod";
import { DEFAULT_RECIPE, SAMPLE_CSV, recipeSchema } from "./schema";
import { typedTask, type TypedTask } from "./service-jobs";
import { customTask, type CustomTask } from "./custom-service";
import { qieTestnet } from "./qie-networks";

export const catalogSchema = z
  .object({
    title: z.string().trim().min(3).max(100),
    fileName: z.string().min(1).max(255),
    input: z.string().min(1).max(120000),
    recipe: recipeSchema,
  })
  .strict();
export type Catalog = z.infer<typeof catalogSchema>;
export const sampleCatalog: Catalog = {
  title: "Supplier catalog",
  fileName: "supplier-catalog.csv",
  input: SAMPLE_CSV,
  recipe: DEFAULT_RECIPE,
};
export const jobTaskSchema = z.union([catalogSchema, typedTask, customTask]);
export type JobTask = Catalog | TypedTask | CustomTask;
export function commitments(task: JobTask = sampleCatalog) {
  if ("kind" in task) {
    const inputHash = hashObject(task);
    return {
      inputHash,
      specHash: hashObject({ version: `agentcourt/${task.kind}/1`, inputHash }),
    };
  }
  const inputHash = hashText(task.input);
  return {
    inputHash,
    specHash: hashObject({ inputHash, recipe: task.recipe }),
  };
}
export const QIE_TESTNET = qieTestnet.chainId;
export const CHECKOUT_PRICE = "0.001";
export const QIE_EXPLORER = qieTestnet.explorer;
export const QIE_TESTNET_RPC = qieTestnet.rpcUrls;
export const pilotInputHash = hashText(SAMPLE_CSV);
export const pilotSpecHash = hashObject({
  inputHash: pilotInputHash,
  recipe: DEFAULT_RECIPE,
});
export const pilotDomain = (escrow: string) => ({
  name: "AgentCourt",
  version: "1",
  chainId: QIE_TESTNET,
  verifyingContract: escrow,
});
