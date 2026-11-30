import { z } from "zod";

export const MAX_UPLOAD_BYTES = 1_000_000;
export const fileReference = z.strictObject({
  fileId: z.uuid(),
  name: z.string().min(1).max(120),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  size: z.number().int().positive().max(MAX_UPLOAD_BYTES),
  mediaType: z.enum([
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/json",
  ]),
  rows: z.number().int().min(0).max(10000),
  columns: z.number().int().min(0).max(40),
});
export type FileReference = z.infer<typeof fileReference>;
