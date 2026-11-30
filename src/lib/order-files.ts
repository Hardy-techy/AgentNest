import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { CustomTask } from "./custom-service";
import { fileReference } from "./file-reference";
import { PublicHttpError } from "./public-http-error";

export async function validateOrderFiles(
  db: SupabaseClient<Database>,
  task: CustomTask,
  userId: string,
) {
  for (const field of task.definition.inputFields.filter(
    (f) => f.type === "file",
  )) {
    if (!task.input[field.name] && !field.required) continue;
    const ref = fileReference.parse(task.input[field.name]);
    const { data, error } = await db.rpc("agentnest_files", {
      action: "read",
      file_id: ref.fileId,
    });
    const row = data as {
      file?: unknown;
      serviceId?: string;
      ownerId?: string;
      expiresAt?: string;
    } | null;
    if (
      error ||
      !row ||
      row.ownerId !== userId ||
      row.serviceId !== task.serviceId ||
      JSON.stringify(fileReference.parse(row.file)) !== JSON.stringify(ref) ||
      !row.expiresAt ||
      Date.parse(row.expiresAt) <
        Date.now() + (task.definition.deliveryMinutes + 5) * 60000
    )
      throw new PublicHttpError(
        "The upload has expired or does not belong to this service. Upload it again.",
        400,
      );
  }
}
