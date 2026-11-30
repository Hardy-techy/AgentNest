import { z } from "zod";
import { inspectLpPool } from "@/lib/lp-analyst";
import { marketNetwork } from "@/lib/pool-networks";
import { tradeDeployment } from "@/lib/lp-services";

const addressPattern = /^0x[0-9a-f]{40}$/i;
const explorerNetworks = new Map([
  ["etherscan.io", "ethereum"],
  ["basescan.org", "base"],
  ["arbiscan.io", "arbitrum"],
  ["bscscan.com", "bsc"],
  ["polygonscan.com", "polygon"],
]);

function matchInput(value: string) {
  if (addressPattern.test(value)) return { address: value, network: null };
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const [network, address, extra] = url.pathname.split("/").filter(Boolean);
    if (!address || extra || !addressPattern.test(address)) return null;
    const chain =
      url.hostname === "dexscreener.com"
        ? network
        : network === "address"
          ? explorerNetworks.get(url.hostname)
          : undefined;
    const parsed = marketNetwork.safeParse(chain);
    if (parsed.success) return { address, network: parsed.data };
  } catch {
    // Invalid address or unsupported link.
  }
  return null;
}

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const kind = z.enum(["trade", "safety"]).safeParse(query.get("service"));
  const raw = query.get("pool")?.trim() ?? "";
  const pool = raw.length <= 500 ? matchInput(raw) : null;
  if (!kind.success || !pool)
    return Response.json(
      {
        error:
          "Paste an EVM pool address or a DEX Screener or block explorer pool link.",
      },
      { status: 400 },
    );
  const supported = marketNetwork.options.filter(
    (chain) => kind.data === "safety" || tradeDeployment(chain),
  );
  if (pool.network && !supported.includes(pool.network))
    return Response.json(
      { error: "This pool’s network is outside this service’s coverage." },
      { status: 400 },
    );
  const results = await Promise.allSettled(
    (pool.network ? [pool.network] : supported).map((network) =>
      inspectLpPool(kind.data, network, pool.address),
    ),
  );
  const matches = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  if (!matches.length)
    return Response.json(
      {
        error:
          kind.data === "trade"
            ? "No active Uniswap V3 pool could be confirmed. Check the address or paste a pool link."
            : "No supported liquidity pool could be confirmed. Check the address or paste a pool link.",
      },
      { status: 404 },
    );
  return Response.json({ matches });
}
