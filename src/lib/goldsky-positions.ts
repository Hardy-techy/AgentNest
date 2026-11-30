import { PublicHttpError } from "./public-http-error";
import { z } from "zod";
import { formatUnits } from "ethers";
import { polymarketSnapshot } from "./defi-jobs";

const decimalUnits = z
  .string()
  .regex(/^-?\d{1,78}$/)
  .nullable()
  .transform((value) => (value === null ? null : formatUnits(value, 6)));
const positionsPage = z.object({
  data: z
    .array(
      z.object({
        address: z.string(),
        token_id: z.string(),
        amount: decimalUnits,
        avg_price: decimalUnits,
        realized_pnl: decimalUnits,
        block_number: z.number().nullable(),
      }),
    )
    .max(100),
  next_cursor: z.string().nullable(),
});

export async function goldskyWalletSnapshot(address: string, key: string) {
  const url = new URL("https://edge.goldsky.com/data/polymarket/positions");
  url.search = new URLSearchParams({
    address,
    include_zero: "true",
    limit: "100",
  }).toString();
  const response = await fetch(url, {
    headers: { "X-API-Key": key },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  }).catch(() => {
    throw new PublicHttpError(
      "The wallet data provider could not be reached. Try again before opening an order.",
    );
  });
  if (!response.ok)
    throw new PublicHttpError(
      `The wallet data provider is unavailable (HTTP ${response.status}).`,
    );

  const page = positionsPage.safeParse(await response.json().catch(() => null));
  if (
    !page.success ||
    page.data.data.some(
      (row) => row.address.toLowerCase() !== address.toLowerCase(),
    )
  )
    throw new PublicHttpError(
      "The wallet data provider returned an unreadable report.",
    );

  const snapshot = polymarketSnapshot.safeParse({
    fetchedAt: new Date().toISOString(),
    open: [],
    closed: [],
    redeemable: [],
    coverageLimited: page.data.next_cursor !== null,
    goldskyPositions: page.data.data.map((row) => ({
      tokenId: row.token_id,
      positionSizeShares: row.amount,
      averageEntryPriceUsdcPerShare: row.avg_price,
      realizedPnlUsdc: row.realized_pnl,
      block: row.block_number,
    })),
  });
  if (!snapshot.success)
    throw new PublicHttpError(
      "The wallet data provider returned an unreadable report.",
    );
  return snapshot.data;
}
