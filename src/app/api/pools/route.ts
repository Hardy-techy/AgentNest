import { isAddress } from "ethers";
import { z } from "zod";
import { marketNetwork, type MarketPool } from "@/lib/pool-networks";

const indexResponse = z.object({
  pairs: z
    .array(
      z.object({
        chainId: z.string(),
        pairAddress: z.string(),
        dexId: z.string(),
        baseToken: z.object({ symbol: z.string() }),
        quoteToken: z.object({ symbol: z.string() }),
        liquidity: z
          .object({ usd: z.number().nonnegative().optional() })
          .nullish(),
        volume: z
          .object({ h24: z.number().nonnegative().optional() })
          .optional(),
        priceUsd: z.string().nullish(),
        txns: z
          .object({
            h24: z
              .object({
                buys: z.number().int().nonnegative(),
                sells: z.number().int().nonnegative(),
              })
              .optional(),
          })
          .optional(),
      }),
    )
    .nullable(),
});

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const network = marketNetwork
    .optional()
    .safeParse(params.get("network") ?? undefined);
  const address = params.get("address")?.trim();
  if (
    !network.success ||
    !address ||
    !/^0x[0-9a-f]{40}$/i.test(address) ||
    !isAddress(address)
  )
    return Response.json(
      {
        error: "Enter a valid EVM pool address.",
      },
      { status: 400 },
    );
  const key = address.toLowerCase();
  const path = network.data
    ? `pairs/${network.data}/${key}`
    : `search?q=${key}`;
  try {
    const response = await fetch(
      `https://api.dexscreener.com/latest/dex/${path}`,
      {
        signal: AbortSignal.timeout(6000),
        redirect: "error",
        next: { revalidate: 30 },
      },
    );
    if (!response.ok) throw new Error("Pool index unavailable");
    const result = indexResponse.parse(await response.json());
    const matches = new Map<string, MarketPool>();
    for (const pool of result.pairs ?? []) {
      const chain = marketNetwork.safeParse(pool.chainId);
      if (
        !chain.success ||
        (network.data && chain.data !== network.data) ||
        pool.pairAddress.toLowerCase() !== key ||
        matches.has(chain.data)
      )
        continue;
      matches.set(chain.data, {
        network: chain.data,
        dex: pool.dexId,
        pair: `${pool.baseToken.symbol} / ${pool.quoteToken.symbol}`,
        liquidityUsd: pool.liquidity?.usd ?? null,
        volume24hUsd: pool.volume?.h24 ?? null,
        priceUsd: pool.priceUsd ?? null,
        buys24h: pool.txns?.h24?.buys ?? null,
        sells24h: pool.txns?.h24?.sells ?? null,
        sourceUrl: `https://dexscreener.com/${chain.data}/${key}`,
      });
    }
    if (!matches.size)
      return Response.json(
        {
          error:
            "No indexed pool matches this address on a supported network. Check that you copied the pool contract address.",
        },
        { status: 404 },
      );
    return Response.json(
      network.data
        ? matches.get(network.data)
        : { matches: [...matches.values()] },
    );
  } catch {
    return Response.json(
      {
        error:
          "The public pool index is temporarily unavailable. Try again shortly.",
      },
      { status: 503 },
    );
  }
}
