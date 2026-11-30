import assert from "node:assert/strict";
import { test } from "node:test";
import { GET } from "../src/app/api/pools/route";

test("pool lookup selects an exact network and address and preserves missing metrics", async (t) => {
  const address = "0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc";
  const request = (network: string, pool = address) =>
    new Request(
      `http://localhost/api/pools?network=${network}&address=${pool}`,
    );
  const pool = {
    chainId: "ethereum",
    pairAddress: address,
    dexId: "uniswap",
    baseToken: { symbol: "WETH" },
    quoteToken: { symbol: "USDC" },
    volume: { h24: 320.5 },
  };
  const fetchMock = t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === `https://api.dexscreener.com/latest/dex/search?q=${address}`)
      return Response.json({
        pairs: [
          pool,
          { ...pool, chainId: "base" },
          { ...pool, chainId: "pulsechain" },
          { ...pool, pairAddress: "0x123" },
        ],
      });
    assert.match(
      url,
      /^https:\/\/api\.dexscreener\.com\/latest\/dex\/pairs\/(base|ethereum)\/0x[0-9a-f]{40}$/,
    );
    return Response.json({ pairs: [pool] });
  });
  assert.equal((await GET(request("bogus"))).status, 400);
  assert.equal((await GET(request("base", "0x123"))).status, 400);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal((await GET(request("base"))).status, 404);
  const response = await GET(request("ethereum"));
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.pair, "WETH / USDC");
  assert.equal(result.volume24hUsd, 320.5);
  assert.equal(result.liquidityUsd, null);
  const detected = await GET(
    new Request(`http://localhost/api/pools?address=${address}`),
  );
  assert.equal(detected.status, 200);
  assert.deepEqual(
    (await detected.json()).matches.map(
      (match: { network: string }) => match.network,
    ),
    ["ethereum", "base"],
  );
});
