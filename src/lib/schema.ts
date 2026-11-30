import { z } from "zod";

export const recipeSchema = z
  .object({
    idColumn: z.string().min(1).max(120),
    nameColumn: z.string().min(1).max(120),
    priceColumn: z.string().min(1).max(120),
    decimal: z.enum(["dot", "comma"]),
    duplicatePolicy: z.literal("first-valid"),
    trim: z.literal(true),
    version: z.literal("product-csv/1"),
  })
  .strict()
  .refine(
    (r) => new Set([r.idColumn, r.nameColumn, r.priceColumn]).size === 3,
    "Select a different source column for each output field.",
  );

export type Recipe = z.infer<typeof recipeSchema>;
export type Product = {
  sourceRow: number;
  id: string;
  name: string;
  price: string;
};
export type Exclusion = { sourceRow: number; reason: string };
export type Delivery = { products: Product[]; excluded: Exclusion[] };
export type Check = {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
};
export type Report = {
  version: string;
  passed: boolean;
  checks: Check[];
  reportHash: string;
  verifiedAt: string;
};
export type Phase =
  | "FUNDED"
  | "ASSIGNED"
  | "SUBMITTED"
  | "PASSED"
  | "FAILED"
  | "DELIVERY_TIMEOUT"
  | "VERIFIER_TIMEOUT"
  | "CANCELLED";
export type ProviderId = "atlas" | "swift" | "faulty" | "gemini";
export type Event = {
  at: string;
  title: string;
  detail: string;
  txHash?: string;
};
export type Allocation = {
  buyer: string;
  provider: string;
  reason: string;
  txHash: string;
};
export type Job = {
  id: string;
  title: string;
  createdAt: string;
  input: string;
  fileName: string;
  inputHash: string;
  specHash: string;
  recipe: Recipe;
  phase: Phase;
  budget: string;
  bond: string;
  penalty: string;
  price?: string;
  provider?: ProviderId;
  delivery?: Delivery;
  deliveryHash?: string;
  execution?: {
    model: string;
    durationMs: number;
    inputTokens?: number;
    totalTokens?: number;
  };
  report?: Report;
  allocation?: Allocation;
  events: Event[];
  deliveryDeadline?: number;
  verificationDeadline?: number;
};

export const PROVIDERS = [
  {
    id: "gemini",
    name: "Gemini Flash-Lite",
    description:
      "Live Google model. Running it sends mapped CSV values to Google. Up to 30 rows.",
    price: "2.00",
    bond: "1.00",
    kind: "Gemini model",
  },
  {
    id: "atlas",
    name: "Atlas",
    description: "Careful normalization with a complete row ledger.",
    price: "2.40",
    bond: "1.00",
    kind: "Scripted local worker",
  },
  {
    id: "swift",
    name: "Swift",
    description: "Same committed rules, lower local test quote.",
    price: "1.80",
    bond: "1.00",
    kind: "Scripted local worker",
  },
  {
    id: "faulty",
    name: "Fault injection",
    description: "Deliberately changes a price to test verification.",
    price: "1.20",
    bond: "1.00",
    kind: "Faulty test fixture",
  },
] as const;

export const SAMPLE_CSV = `SKU,Product name,Unit price
  AC-101  ,  Ceramic coffee cup  ,12.50
AC-102,Linen notebook,8.90
AC-101,Duplicate coffee cup,12.50
AC-103,Desk lamp,invalid
AC-104,Oak pen tray,24.00
AC-105,,6.00
AC-106,"Canvas tote, natural",15.75`;

export const DEFAULT_RECIPE: Recipe = {
  idColumn: "SKU",
  nameColumn: "Product name",
  priceColumn: "Unit price",
  decimal: "dot",
  duplicatePolicy: "first-valid",
  trim: true,
  version: "product-csv/1",
};

export const deliverySchema = z
  .object({
    products: z
      .array(
        z
          .object({
            sourceRow: z.number().int().positive(),
            id: z.string(),
            name: z.string(),
            price: z.string(),
          })
          .strict(),
      )
      .max(5000),
    excluded: z
      .array(
        z
          .object({
            sourceRow: z.number().int().positive(),
            reason: z.string(),
          })
          .strict(),
      )
      .max(5000),
  })
  .strict();
