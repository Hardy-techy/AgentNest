import { database } from "./supabase";
import type { JobDelivery, Pilot } from "./qie-pilot";
import type { ServiceKind } from "./service-jobs";
import { id } from "ethers";
import { customDefinition, type CustomDefinition } from "./custom-service";
import type { Database } from "./database.types";
import { executionApi } from "./execution-api";

export type Service = {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  wallet: string;
  active: boolean;
  kind: ServiceKind;
  agent_id?: string | null;
  definition?: CustomDefinition;
  rating?: { average: number; count: number };
};
export function listingService(
  row: Database["public"]["Tables"]["agentcourt_services"]["Row"],
): Service {
  if (row.kind.startsWith("custom:"))
    return {
      ...row,
      kind: "custom",
      definition: customDefinition.parse(row.custom_definition),
    };
  return { ...row, kind: row.kind as ServiceKind };
}

export function customServiceMessage(
  user: string,
  listing: {
    wallet: string;
    agentId: string;
    serviceId: string;
    name: string;
    description: string;
    active: boolean;
    definition: CustomDefinition;
  },
) {
  return [
    "AgentCourt custom service v1",
    user,
    listing.wallet,
    listing.agentId,
    listing.serviceId,
    listing.name,
    listing.description,
    listing.active ? "Active" : "Paused",
    id(JSON.stringify(listing.definition)),
  ].join("\n");
}
export type AgentProfileRecord = {
  id: string;
  owner_id: string;
  name: string;
  description: string;
};

export async function agentProfiles(owner?: string) {
  const profiles = database()
    .from("agentcourt_agents")
    .select("*")
    .order("name");
  const { data, error } = await (owner
    ? profiles.eq("owner_id", owner)
    : profiles);
  if (error) throw error;
  return data;
}
export type SharedCase = {
  id: string;
  title: string;
  buyer_id: string;
  provider_id: string;
  service_id: string;
  snapshot: Pilot<JobDelivery>;
  revision: number;
  updated_at: string;
  lease_id?: string;
};
export async function serviceList() {
  const { data, error } = await database()
    .from("agentcourt_services")
    .select("*")
    .eq("active", true)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map(listingService);
}

export async function serviceRatingSummaries(ids: string[]) {
  const batches = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    batches.push(
      database().rpc("agentcourt_rating_summary", {
        service_ids: ids.slice(offset, offset + 100),
      }),
    );
  }
  const results = await Promise.all(batches);
  return new Map(
    results.flatMap(({ data }) =>
      (data ?? []).map((rating) => [rating.service_id, rating] as const),
    ),
  );
}
export async function caseList() {
  const { data, error } = await database()
    .from("agentcourt_cases")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data as unknown as SharedCase[];
}
export async function getSharedCase(id: string) {
  const { data, error } = await database()
    .from("agentcourt_cases")
    .select("*")
    .eq("id", id)
    .single();
  if (error)
    throw new Error("This case is unavailable to the signed-in account.");
  return data as unknown as SharedCase;
}
export async function saveSharedCase(
  row: SharedCase,
  pilot: Pilot<JobDelivery>,
) {
  if (!row.lease_id) throw new Error("Acquire the case before saving.");
  if (row.snapshot.checkout === "native")
    return executionApi<SharedCase>(
      {
        id: row.id,
        revision: row.revision,
        lease: row.lease_id,
        snapshot: pilot,
      },
      "/api/qie/checkpoint",
    );
  const { data, error } = await database()
    .from("agentcourt_cases")
    .update({ snapshot: pilot, revision: row.revision + 1 })
    .eq("id", row.id)
    .eq("revision", row.revision)
    .eq("lease_id", row.lease_id)
    .select("*")
    .single();
  if (error)
    throw new Error(
      "This case changed in another session. Reload its latest progress.",
    );
  return data as unknown as SharedCase;
}
export function providerMessage(
  user: string,
  profile: {
    name: string;
    description: string;
    wallet: string;
    active: boolean;
    kind?: ServiceKind;
  },
) {
  return [
    "AgentCourt provider listing",
    user,
    profile.wallet,
    profile.name,
    profile.description,
    profile.active ? "Active" : "Paused",
    ...(profile.kind ? [profile.kind] : []),
  ].join("\n");
}
