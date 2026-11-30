import { publicPoolReport, type PoolReportInput } from "../src/lib/lp-analyst";
import { lpListingIds } from "../src/lib/lp-services";
import { customDelivery, customTask } from "../src/lib/custom-service";

export async function deliver(raw: unknown) {
  const task = customTask.parse(raw);
  const kind =
    task.serviceId === lpListingIds.trade
      ? "trade"
      : task.serviceId === lpListingIds.safety
        ? "safety"
        : null;
  if (!kind) throw new Error("This worker only handles LP Analyst services.");
  return customDelivery.parse({
    kind: "custom",
    result: await publicPoolReport(kind, task.input as PoolReportInput),
  });
}
