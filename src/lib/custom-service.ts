import { parseUnits } from "ethers";
import { z } from "zod";
import type { JobTask } from "./qie-spec";
import { lpServiceKind, lpVerifiedRelease } from "./lp-services";
import { qieReportKind, qieReportRelease } from "./qie-report-services";
import { fileReference } from "./file-reference";

export const customFieldTypes = [
  "string",
  "number",
  "boolean",
  "array",
  "object",
  "file",
] as const;
const fieldName = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .refine(
    (value) =>
      ![
        "constructor",
        "prototype",
        "toString",
        "valueOf",
        "hasOwnProperty",
        "toLocaleString",
        "isPrototypeOf",
        "propertyIsEnumerable",
      ].includes(value),
  );
const field = z.strictObject({
  name: fieldName,
  type: z.enum(customFieldTypes),
  required: z.boolean(),
  description: z.string().max(300),
});
export const customDefinition = z
  .strictObject({
    priceTest: z
      .string()
      .regex(/^\d{1,3}(?:\.\d{1,6})?$/)
      .refine((value) => Number(value) > 0 && Number(value) <= 100)
      .optional(),
    priceQie: z
      .string()
      .regex(/^\d{1,3}(?:\.\d{1,18})?$/)
      .refine((value) => Number(value) > 0 && Number(value) <= 100)
      .optional(),
    deliveryMinutes: z.number().int().min(5).max(720),
    inputFields: z.array(field).max(20),
    outputFields: z
      .array(field.extend({ matchesInput: fieldName.optional() }))
      .max(20),
  })
  .refine(
    ({ inputFields }) =>
      inputFields.filter((f) => f.type === "file").length <= 1,
    "Use one file input per service.",
  )
  .refine(
    (definition) =>
      Boolean(definition.priceTest) !== Boolean(definition.priceQie),
    "Set exactly one service price.",
  )
  .refine(
    ({ inputFields, outputFields }) =>
      new Set(inputFields.map((f) => f.name)).size === inputFields.length &&
      new Set(outputFields.map((f) => f.name)).size === outputFields.length,
    "Use unique input and output field names.",
  )
  .refine(
    ({ inputFields, outputFields }) =>
      outputFields.every(
        (f) =>
          !f.matchesInput ||
          (f.required &&
            inputFields.some(
              (i) =>
                i.name === f.matchesInput && i.type === f.type && i.required,
            )),
      ),
    "A matching output must reference a required input of the same type, and both fields must be required.",
  );
export type CustomDefinition = z.infer<typeof customDefinition>;
const outputRulesRelease = "output-rules-v1";
const settlementMode = z.enum([
  lpVerifiedRelease,
  qieReportRelease,
  outputRulesRelease,
]);

export function defaultMainnetCustomSettlement(serviceId: string) {
  if (lpServiceKind(serviceId)) return lpVerifiedRelease;
  if (qieReportKind(serviceId)) return qieReportRelease;
  return outputRulesRelease;
}

export function hasAutomaticMainnetSettlement(task: {
  serviceId: string;
  title: string;
  definition: Pick<CustomDefinition, "priceQie">;
  settlement?: z.infer<typeof settlementMode>;
}) {
  return Boolean(
    task.definition.priceQie &&
    task.settlement === defaultMainnetCustomSettlement(task.serviceId) &&
    (task.settlement !== qieReportRelease ||
      qieReportKind(task.serviceId, task.title)),
  );
}

const jsonValues = z
  .record(fieldName, z.json())
  .refine((value) => JSON.stringify(value).length <= 60_000);
export const customTask = z
  .strictObject({
    kind: z.literal("custom"),
    serviceId: z.uuid(),
    title: z.string().trim().min(3).max(100),
    definition: customDefinition,
    input: jsonValues,
    settlement: settlementMode.optional(),
  })
  .refine(
    (task) => !task.settlement || hasAutomaticMainnetSettlement(task),
    "Automatic settlement requires an eligible Mainnet service.",
  );
export const customDelivery = z.strictObject({
  kind: z.literal("custom"),
  files: z.array(fileReference).max(4).optional(),
  result: z
    .union([z.record(z.string(), z.json()), z.array(z.json())])
    .refine((value) => JSON.stringify(value).length <= 60_000),
});
export type CustomResult = z.infer<typeof customDelivery>["result"];
export type CustomTask = z.infer<typeof customTask>;

export function customFieldIssues(
  fields: CustomDefinition["inputFields"],
  values: Record<string, unknown>,
) {
  const issues: string[] = [];
  for (const { name, type, required } of fields) {
    if (!Object.hasOwn(values, name)) {
      if (required) issues.push(`${name} is required.`);
      continue;
    }
    const value = values[name];
    if (type === "file") {
      if (!fileReference.safeParse(value).success)
        issues.push(`${name} needs a validated CSV or Excel upload.`);
      continue;
    }
    const actual =
      value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    if (
      actual !== type ||
      (type === "string" && required && !String(value).trim())
    )
      issues.push(`${name} must be a ${type}.`);
  }
  for (const name of Object.keys(values))
    if (!fields.some((field) => field.name === name))
      issues.push(`${name} is not declared.`);
  return issues;
}

export function testEscrowTerms(task?: JobTask) {
  return listingEscrowTerms(
    task && "kind" in task && task.kind === "custom"
      ? task.definition
      : undefined,
  );
}

export function listingEscrowTerms(definition?: CustomDefinition) {
  const price = parseUnits(definition?.priceTest ?? "2", 6);
  return {
    price,
    budget: price + parseUnits("3", 6),
    deliverySeconds: (definition?.deliveryMinutes ?? 60) * 60,
  };
}
