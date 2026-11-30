import type { AgentProfileRecord, Service } from "./marketplace";
import type { ServiceKind } from "./service-jobs";

export const agentSpecialties = {
  polymarket: {
    name: "Polymarket Agent",
    description:
      "Review a wallet, find what drove its realized gains and losses, or analyze price moves and trading activity in a market.",
    kinds: ["polymarket", "polymarket-redeemable", "polymarket-market"],
  },
  defi: {
    name: "DeFi Risk Agent",
    description:
      "Inspect liquidity pools and contract controls, or stress-test an Aave position.",
    kinds: ["liquidity", "contract-security", "aave"],
  },
  operations: {
    name: "Operations Agent",
    description: "Verify product catalogs and reconcile treasury payouts.",
    kinds: ["catalog", "treasury"],
  },
} as const satisfies Record<
  string,
  { name: string; description: string; kinds: readonly ServiceKind[] }
>;

export function marketplaceAgents(
  services: Service[],
  profiles: AgentProfileRecord[] = [],
) {
  const published = new Map<string, Service[]>();
  for (const service of services) {
    if (!service.active || !service.agent_id) continue;
    const listings = published.get(service.agent_id) ?? [];
    listings.push(service);
    published.set(service.agent_id, listings);
  }
  const registered = profiles.flatMap((profile) => {
    const listings = published.get(profile.id);
    if (!listings?.length) return [];
    return [
      {
        id: profile.id,
        specialty: "registered",
        name: profile.name,
        description: profile.description,
        wallet: listings[0].wallet,
        services: listings,
      },
    ];
  });
  const builtIn = Object.entries(agentSpecialties).flatMap(
    ([specialty, definition]) => {
      const operators = new Map<string, Service[]>();
      const kinds: readonly ServiceKind[] = definition.kinds;
      for (const service of services) {
        if (
          !service.active ||
          service.agent_id ||
          !kinds.includes(service.kind)
        )
          continue;
        const wallet = service.wallet.toLowerCase();
        const listings = operators.get(wallet) ?? [];
        listings.push(service);
        operators.set(wallet, listings);
      }
      return [...operators].map(([wallet, listings]) => ({
        id: `${specialty}-${wallet}`,
        specialty,
        name: definition.name,
        description: definition.description,
        wallet: listings[0].wallet,
        services: listings.sort(
          (a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind),
        ),
      }));
    },
  );
  return [...registered, ...builtIn];
}

export type MarketplaceAgent = ReturnType<typeof marketplaceAgents>[number];
