import { PublicHttpError } from "./public-http-error";
import { formatUnits, parseUnits } from "ethers";
import { z } from "zod";
import { analyzedMarket, type DefiTask } from "./defi-jobs";

type WalletSnapshot = Extract<
  DefiTask,
  { kind: "polymarket-redeemable" }
>["snapshot"];
type MarketSnapshot = Extract<
  DefiTask,
  { kind: "polymarket-market" }
>["snapshot"];
type MarketEvidence = NonNullable<MarketSnapshot["analysisEvidence"]>;

export function walletPerformance(
  positions: NonNullable<WalletSnapshot["goldskyPositions"]>,
) {
  const ranked = positions
    .flatMap((row) =>
      row.realizedPnlUsdc === null
        ? []
        : [
            {
              row,
              pnl: parseUnits(row.realizedPnlUsdc, 6),
            },
          ],
    )
    .sort((a, b) =>
      a.pnl === b.pnl
        ? a.row.tokenId.localeCompare(b.row.tokenId, "en")
        : a.pnl > b.pnl
          ? -1
          : 1,
    );
  const winners = ranked.filter(({ pnl }) => pnl > 0n);
  const losses = ranked.filter(({ pnl }) => pnl < 0n).reverse();
  const top = winners.slice(0, 3);
  const sum = (rows: typeof ranked) =>
    rows.reduce((total, row) => total + row.pnl, 0n);
  const gains = sum(winners);
  const net = sum(ranked);
  return {
    observedPositions: positions.length,
    positionsWithPnl: ranked.length,
    netRealizedPnlUsdc: ranked.length ? formatUnits(net, 6) : null,
    netExcludingBiggestWinnerUsdc: winners.length
      ? formatUnits(net - winners[0].pnl, 6)
      : null,
    topThreeShareOfGainsPercent:
      gains > 0n ? Number((sum(top) * 10_000n) / gains) / 100 : null,
    biggestWinners: top.map(({ row }) => row),
    biggestLosses: losses.slice(0, 3).map(({ row }) => row),
  };
}

const activityPage = z.object({
  data: z
    .array(
      z.object({
        token_id: z.string(),
        order_type: z.literal("taker"),
        event_type: z.literal("TRADE"),
        block_timestamp: z.number().int().positive().nullable(),
        block_number: z.number().int().positive(),
        transaction_hash: z
          .string()
          .regex(/^0x[0-9a-f]{64}$/i)
          .nullable(),
        price: z.number().min(0).max(1).nullable(),
        amount_usdc: z.number().nonnegative().nullable(),
      }),
    )
    .max(150),
  next_cursor: z.string().nullable(),
});

export async function marketTradeEvidence(
  market: z.infer<typeof analyzedMarket>,
  key: string,
  windowStart: string,
  windowEnd: string,
): Promise<MarketEvidence["markets"][number]> {
  const outcomes = await Promise.all(
    market.outcomes.map(async (outcome) => {
      const url = new URL("https://edge.goldsky.com/data/polymarket/activity");
      url.search = new URLSearchParams({
        token_id: outcome.tokenId,
        event_type: "TRADE",
        order_type: "taker",
        start_time: windowStart,
        end_time: windowEnd,
        limit: "150",
      }).toString();
      const response = await fetch(url, {
        headers: { "X-API-Key": key },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(13_000),
      }).catch(() => {
        throw new PublicHttpError(
          "Trade history could not be reached. Try again before opening an order.",
        );
      });
      if (!response.ok)
        throw new PublicHttpError(
          `Trade history is unavailable (HTTP ${response.status}).`,
        );
      const page = activityPage.safeParse(
        await response.json().catch(() => null),
      );
      if (
        !page.success ||
        page.data.data.some((row) => row.token_id !== outcome.tokenId)
      )
        throw new PublicHttpError(
          "The trade feed returned an unreadable snapshot.",
        );
      const start = Date.parse(windowStart);
      const end = Date.parse(windowEnd);
      const trades = page.data.data
        .flatMap((row) =>
          row.block_timestamp !== null &&
          row.block_timestamp * 1000 >= start &&
          row.block_timestamp * 1000 <= end &&
          row.transaction_hash !== null &&
          row.price !== null &&
          row.amount_usdc !== null
            ? [
                {
                  time: row.block_timestamp,
                  block: row.block_number,
                  transaction: row.transaction_hash,
                  priceUsdc: row.price,
                  amountUsdc: row.amount_usdc,
                },
              ]
            : [],
        )
        .sort((a, b) => b.block - a.block);
      return {
        ...outcome,
        trades,
        coverageLimited:
          page.data.next_cursor !== null ||
          trades.length !== page.data.data.length,
      };
    }),
  );
  return { ...market, outcomes };
}

export function analyzeMarketTrades(evidence: MarketEvidence) {
  return evidence.markets.map(({ outcomes, ...market }) => ({
    ...market,
    outcomes: outcomes.map(({ trades, ...outcome }) => {
      const first = trades.at(-1);
      const last = trades[0];
      const largest = [...trades]
        .sort((a, b) => b.amountUsdc - a.amountUsdc)
        .slice(0, 3);
      const volume = trades.reduce(
        (total, trade) => total + trade.amountUsdc,
        0,
      );
      return {
        ...outcome,
        fillCount: trades.length,
        firstPriceUsdc: first?.priceUsdc ?? null,
        lastPriceUsdc: last?.priceUsdc ?? null,
        changeCents:
          first && last && first.block !== last.block
            ? Number(((last.priceUsdc - first.priceUsdc) * 100).toFixed(4))
            : null,
        observedVolumeUsdc: Number(volume.toFixed(6)),
        topThreeFillSharePercent:
          volume > 0
            ? Number(
                (
                  (largest.reduce(
                    (total, trade) => total + trade.amountUsdc,
                    0,
                  ) *
                    100) /
                  volume
                ).toFixed(4),
              )
            : null,
        firstTradeAt: first?.time ?? null,
        lastTradeAt: last?.time ?? null,
        evidence: [...new Set([first, last, ...largest])].filter(
          (trade) => trade !== undefined,
        ),
      };
    }),
  }));
}
