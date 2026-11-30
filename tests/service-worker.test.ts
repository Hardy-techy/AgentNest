import assert from "node:assert/strict";
import { test } from "node:test";
import { Interface } from "ethers";
import { liquidityRequest, poolHealthRequest } from "../src/lib/service-jobs";
import { poolHealthReport } from "../src/lib/pool-health";
import { commitments } from "../src/lib/qie-spec";
import { previewService, runService } from "../src/lib/service-worker";

test("pool preview pins the block and reproduces price impact from raw reserves", async (t) => {
  const pool = "0x0000000000000000000000000000000000000001";
  const token0 = "0x0000000000000000000000000000000000000002";
  const token1 = "0x0000000000000000000000000000000000000003";
  const hash = `0x${"1".repeat(64)}`;
  let blockHash = hash;
  const abi = new Interface([
    "function token0() view returns (address)",
    "function token1() view returns (address)",
    "function getReserves() view returns (uint112,uint112,uint32)",
    "function decimals() view returns (uint8)",
  ]);
  const values = {
    token0: [token0],
    token1: [token1],
    getReserves: [1000000n, 2000000n, 0],
    decimals: [2],
  };
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, opts: RequestInit) => {
      const { method, params } = JSON.parse(String(opts.body));
      if (method === "eth_chainId") return Response.json({ result: "0x7bf" });
      if (method === "eth_getBlockByNumber")
        return Response.json({ result: { number: "0x2a", hash: blockHash } });
      assert.equal(method, "eth_call");
      assert.equal(params[1], "0x2a");
      const fn = abi.getFunction(params[0].data)!;
      if (fn.name === "decimals") assert.equal(params[0].to, token1);
      return Response.json({
        result: abi.encodeFunctionResult(
          fn,
          values[fn.name as keyof typeof values],
        ),
      });
    },
  );
  const request = liquidityRequest.parse({
    kind: "liquidity",
    title: "Pool check",
    pool,
    side: "token1",
    amount: "410",
    maxImpactBps: 200,
  });
  const { task, delivery } = await previewService(request);
  assert.equal(task.kind, "liquidity");
  assert.equal(delivery.kind, "liquidity");
  assert.ok("impactBps" in delivery);
  assert.equal(task.blockHash, hash);
  assert.equal(delivery.impactBps, 201);
  assert.equal(delivery.withinLimit, false);
  assert.deepEqual(await runService(task), delivery);
  assert.equal(delivery.network, undefined);
  assert.notEqual(
    commitments(task).specHash,
    commitments({ ...task, maxImpactBps: 201 }).specHash,
  );
  blockHash = `0x${"2".repeat(64)}`;
  await assert.rejects(runService(task), /no longer canonical/);
  await assert.rejects(
    previewService({ ...request, network: "base" }),
    /wrong network/,
  );
});

test("address-only V3 report is reproduced at the approved block", async (t) => {
  const pool = "0x99ac8cA7087fA4A2A1FB6357269965A2014ABc35";
  const token0 = "0x0000000000000000000000000000000000000002";
  const token1 = "0x0000000000000000000000000000000000000003";
  const abi = new Interface([
    "function getReserves() view returns (uint112,uint112,uint32)",
    "function token0() view returns (address)",
    "function token1() view returns (address)",
    "function decimals() view returns (uint8)",
    "function balanceOf(address) view returns (uint256)",
    "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
    "function liquidity() view returns (uint128)",
    "function fee() view returns (uint24)",
  ]);
  const values = {
    token0: [token0],
    token1: [token1],
    decimals: [6],
    balanceOf: [5000000n],
    slot0: [2n ** 96n, -2, 0, 0, 0, 0, true],
    liquidity: [100n],
    fee: [3000],
  };
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, request: RequestInit) => {
      const { method, params } = JSON.parse(String(request.body));
      if (method === "eth_chainId") return Response.json({ result: "0x1" });
      if (method === "eth_getBlockByNumber")
        return Response.json({
          result: { number: "0x2a", hash: `0x${"1".repeat(64)}` },
        });
      assert.equal(params[1], "0x2a");
      const fn = abi.getFunction(params[0].data.slice(0, 10))!;
      if (fn.name === "getReserves")
        return Response.json({ error: { code: 3 } });
      return Response.json({
        result: abi.encodeFunctionResult(
          fn,
          values[fn.name as keyof typeof values],
        ),
      });
    },
  );
  const { task, delivery } = await previewService(
    poolHealthRequest.parse({
      kind: "liquidity",
      mode: "health",
      network: "ethereum",
      pool,
      title: "Pool report",
    }),
  );
  assert.ok("mode" in delivery);
  assert.equal(delivery.state.protocol, "v3");
  assert.deepEqual(delivery.state, {
    protocol: "v3",
    balance0: "5000000",
    balance1: "5000000",
    sqrtPriceX96: (2n ** 96n).toString(),
    activeLiquidity: "100",
    tick: -2,
    feePips: 3000,
    unlocked: true,
  });
  assert.deepEqual(await runService(task), delivery);
  assert.equal(delivery.healthScore, undefined);
  const historicalReport = poolHealthReport(delivery);
  assert.equal(historicalReport.healthScore.score, 100);
  assert.equal(
    historicalReport.scoreSource,
    "computed-from-delivered-evidence",
  );
  assert.equal(historicalReport.evidence, delivery);

  values.liquidity = [0n];
  const scored = await previewService(
    poolHealthRequest.parse({
      kind: "liquidity",
      mode: "health",
      scoreVersion: "pool-health/1",
      network: "ethereum",
      pool,
      title: "Pool report",
    }),
  );
  assert.ok("mode" in scored.delivery);
  assert.equal(scored.delivery.healthScore?.score, 80);
  assert.deepEqual(
    scored.delivery.healthScore?.checks
      .filter((check) => !check.passed)
      .map((check) => check.id),
    ["active-liquidity"],
  );
  assert.equal(poolHealthReport(scored.delivery).scoreSource, "delivered");
  assert.deepEqual(await runService(scored.task), scored.delivery);
});
