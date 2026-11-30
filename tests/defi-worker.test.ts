import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Interface, id, zeroPadValue } from "ethers";
import {
  defiRequest,
  defiTask,
  parsePolymarketLink,
} from "../src/lib/defi-jobs";
import { previewDefi, runDefi } from "../src/lib/defi-worker";
import { historicalMarket } from "../src/lib/polymarket-market-catalog";
import { marketplaceAgents } from "../src/lib/marketplace-agents";
import type { Service } from "../src/lib/marketplace";
import { initializeTestnetPilotSigner } from "../src/lib/qie-signer";

const wallet = "0x0000000000000000000000000000000000000001";
const implementation = "0x0000000000000000000000000000000000000002";

test("each Polymarket service reproduces its own signed snapshot", async (t) => {
  const previous = process.cwd();
  const directory = await mkdtemp(join(tmpdir(), "agentcourt-defi-"));
  process.chdir(directory);
  t.after(async () => {
    process.chdir(previous);
    await rm(directory, { recursive: true });
  });
  await initializeTestnetPilotSigner("verifier");
  const market = `0x${"1".repeat(64)}`;
  const other = `0x${"2".repeat(64)}`;
  const row = (
    condition_id: string,
    current_value: number,
    realized_pnl: number,
    redeemable = false,
  ) => ({
    condition_id,
    title: "Example market",
    event_slug: "example-market",
    outcome: "Yes",
    current_value,
    realized_pnl,
    redeemable,
  });
  t.mock.method(globalThis, "fetch", async (input: URL | string) => {
    const url = new URL(input);
    if (url.hostname === "gamma-api.polymarket.com") {
      assert.equal(url.pathname, "/events/slug/example-market");
      return Response.json({
        slug: "example-market",
        title: "Example event",
        markets: [
          {
            slug: "first-option",
            question: "First option?",
            liquidity: "217.25",
            volume24hr: 43.5,
            outcomes: '["Yes","No"]',
            outcomePrices: '["0.675","0.325"]',
            closed: false,
          },
          {
            slug: "second-option",
            question: "Second option?",
            outcomes: ["Yes", "No"],
            outcomePrices: [0.2, 0.8],
          },
        ],
      });
    }
    assert.equal(url.pathname, "/v2/positions");
    const status = url.searchParams.get("status");
    return Response.json({
      data:
        status === "CLOSED"
          ? [row(market, 0, -8), row(other, 0, 5)]
          : status === "REDEEMABLE"
            ? [row(other, 2, 0, true)]
            : [
                row(market, 20, 0),
                { ...row(market, 30, 0), outcome: "No" },
                row(other, 50, 0),
                row(other, 2, 0, true),
              ],
      pagination: { has_more: false, next_cursor: null },
    });
  });
  const { task, delivery } = await previewDefi(
    defiRequest.parse({
      kind: "polymarket",
      title: "Wallet report",
      address: wallet,
    }),
  );
  assert.equal(delivery.kind, "polymarket");
  assert.equal(delivery.openPositionValueUsd, 100);
  assert.equal(delivery.largestMarketExposurePercent, 50);
  assert.equal(delivery.realizedPnlUsd, -3);
  assert.equal(delivery.snapshot.redeemable.length, 1);
  assert.deepEqual(await runDefi(task), delivery);
  assert.equal(task.kind, "polymarket");
  const changed = structuredClone(task);
  changed.snapshot.open[0].positionValueUsd = 200;
  await assert.rejects(
    runDefi(defiTask.parse(changed)),
    /snapshot signature is invalid/,
  );
  assert.throws(
    () => parsePolymarketLink("https://example.com/event/example-market"),
    /Polymarket event or market link/,
  );
  const marketReport = await previewDefi(
    defiRequest.parse({
      kind: "polymarket-market",
      title: "Market Snapshot",
      ...parsePolymarketLink(
        "https://polymarket.com/event/example-market/first-option?ref=sample",
      ),
    }),
  );
  assert.equal(marketReport.delivery.kind, "polymarket-market");
  assert.deepEqual(
    marketReport.delivery.markets.map((entry) => [
      entry.liquidityUsd,
      entry.volume24hUsd,
      entry.outcomes[0].impliedProbabilityPercent,
    ]),
    [[217.25, 43.5, 67.5]],
  );
  assert.deepEqual(await runDefi(marketReport.task), marketReport.delivery);
  const redeemable = await previewDefi(
    defiRequest.parse({
      kind: "polymarket-redeemable",
      title: "Redeemable Positions",
      address: wallet,
    }),
  );
  assert.equal(redeemable.delivery.kind, "polymarket-redeemable");
  assert.equal(redeemable.delivery.redeemablePositionCount, 1);
  assert.equal(redeemable.delivery.markedValueUsd, 2);
  assert.deepEqual(await runDefi(redeemable.task), redeemable.delivery);
  assert.equal(redeemable.task.kind, "polymarket-redeemable");
  await assert.rejects(
    runDefi({ ...redeemable.task, address: implementation }),
    /snapshot signature is invalid/,
  );
});

test("Goldsky wallet reports retain position units and verify from signed evidence", async (t) => {
  const previous = process.cwd();
  const directory = await mkdtemp(join(tmpdir(), "agentcourt-goldsky-"));
  process.chdir(directory);
  t.after(async () => {
    process.chdir(previous);
    await rm(directory, { recursive: true });
  });
  await initializeTestnetPilotSigner("verifier");
  const key = process.env.GOLDSKY_FEEDS_API_KEY;
  const metadataKey = process.env.SOCIAL_FETCH_API_KEY;
  process.env.GOLDSKY_FEEDS_API_KEY = "test-goldsky-key";
  t.after(() => {
    if (key === undefined) delete process.env.GOLDSKY_FEEDS_API_KEY;
    else process.env.GOLDSKY_FEEDS_API_KEY = key;
    if (metadataKey === undefined) delete process.env.SOCIAL_FETCH_API_KEY;
    else process.env.SOCIAL_FETCH_API_KEY = metadataKey;
  });
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (input: URL, options: RequestInit) => {
      const endpoint = new URL(input);
      if (endpoint.origin === "https://api.socialfetch.dev") {
        if (endpoint.pathname.endsWith("/wide-event"))
          return new Response(null, { status: 503 });
        assert.equal(endpoint.pathname, "/v1/polymarket/events/example-event");
        assert.equal(
          new Headers(options.headers).get("x-api-key"),
          "test-metadata-key",
        );
        return Response.json({
          data: {
            lookupStatus: "found",
            event: {
              slug: "example-event",
              title: "Example event",
              negRisk: true,
              volume: { total: "45678.90" },
              markets: [
                {
                  slug: "example-market",
                  eventSlug: "example-event",
                  question: "Will the example happen?",
                  status: "closed",
                  winningOutcome: "No",
                  volume: { total: "12345.67" },
                  closedAt: "2026-04-05T12:00:00Z",
                  resolution: { source: "Official results" },
                  outcomes: historicalMarket.market.outcomes.map((row) => ({
                    name: row.label,
                    tokenId: row.tokenId,
                  })),
                },
                {
                  slug: "other-market",
                  question: "Will the other option happen?",
                  groupTitle: "Winning option",
                  status: "closed",
                  winningOutcome: "Yes",
                  volume: { total: "23456.78" },
                  outcomes: [
                    { name: "Yes", tokenId: null },
                    { name: "No", tokenId: null },
                  ],
                },
              ],
            },
          },
        });
      }
      if (endpoint.origin === "https://gamma-api.polymarket.com") {
        assert.equal(endpoint.pathname, "/events/slug/wide-event");
        return Response.json({
          slug: "wide-event",
          title: "A six-option event",
          volume: 88513.42,
          negRisk: true,
          markets: Array.from({ length: 6 }, (_, index) => ({
            slug: `wide-option-${index + 1}`,
            question: `Will option ${index + 1} win?`,
            groupItemTitle: `Option ${index + 1}`,
            closed: true,
            umaResolutionStatus: "resolved",
            volumeNum: 1000 * (index + 1),
            endDate: "2026-04-05T12:00:00Z",
            outcomes: '["Yes","No"]',
            outcomePrices: index === 5 ? '["1","0"]' : '["0","1"]',
            clobTokenIds:
              index === 0 ? [] : [String(100 + index), String(200 + index)],
          })),
        });
      }
      assert.equal(endpoint.origin, "https://edge.goldsky.com");
      if (input.pathname === "/data/polymarket/activity") {
        const token = input.searchParams.get("token_id");
        assert.equal(input.searchParams.get("order_type"), "taker");
        assert.equal(
          input.searchParams.get("end_time"),
          "2026-04-05T12:00:00.000Z",
        );
        return Response.json({
          data: [0.65, 0.45].map((price, index) => ({
            token_id: token,
            order_type: "taker",
            event_type: "TRADE",
            block_timestamp: 1775380000 - index * 10,
            block_number: 200 - index,
            transaction_hash: id(`${token}-${index}`),
            price,
            amount_usdc: 40 - index * 20,
          })),
          next_cursor: "older-fills",
        });
      }
      assert.equal(input.pathname, "/data/polymarket/positions");
      assert.equal(input.searchParams.get("address"), wallet);
      assert.equal(input.searchParams.get("include_zero"), "true");
      assert.equal(
        new Headers(options.headers).get("X-API-Key"),
        "test-goldsky-key",
      );
      return Response.json({
        data: [
          {
            address: wallet,
            token_id: "12812",
            amount: "12500001",
            avg_price: "340000",
            realized_pnl: "-1234567",
            block_number: 78412233,
          },
        ],
        next_cursor: "next-page",
      });
    },
  );
  const request = defiRequest.parse({
    kind: "polymarket",
    title: "Wallet report",
    address: wallet,
  });
  const { task, delivery } = await previewDefi(request);
  assert.equal(delivery.kind, "polymarket");
  assert.deepEqual(delivery.snapshot.goldskyPositions, [
    {
      tokenId: "12812",
      positionSizeShares: "12.500001",
      averageEntryPriceUsdcPerShare: "0.34",
      realizedPnlUsdc: "-1.234567",
      block: 78412233,
    },
  ]);
  assert.equal(delivery.snapshot.coverageLimited, true);
  assert.equal(delivery.openPositionValueUsd, null);
  assert.deepEqual(await runDefi(task), delivery);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(task.kind, "polymarket");
  task.snapshot.goldskyPositions![0].realizedPnlUsdc = "2";
  await assert.rejects(runDefi(task), /snapshot signature is invalid/);

  const performance = await previewDefi(
    defiRequest.parse({
      kind: "polymarket-redeemable",
      analysis: "wallet-performance/1",
      title: "Wallet Performance Breakdown",
      address: wallet,
    }),
  );
  assert.equal(performance.delivery.kind, "polymarket-redeemable");
  assert.equal(
    performance.delivery.walletPerformance?.netRealizedPnlUsdc,
    "-1.234567",
  );
  assert.equal(performance.delivery.walletPerformance?.biggestLosses.length, 1);
  assert.equal(
    performance.delivery.walletPerformance?.topThreeShareOfGainsPercent,
    null,
  );
  assert.deepEqual(await runDefi(performance.task), performance.delivery);

  const report = await previewDefi(
    defiRequest.parse({
      kind: "polymarket-market",
      analysis: "goldsky-market/1",
      title: "Polymarket Market Analysis",
      eventSlug: historicalMarket.eventSlug,
      marketSlug: historicalMarket.market.slug,
    }),
  );
  assert.equal(report.delivery.kind, "polymarket-market");
  assert.deepEqual(
    report.delivery.analysisEvidence?.eventOverview,
    historicalMarket.eventOverview,
  );
  assert.equal(
    report.delivery.analysisEvidence?.eventOverview?.optionCount,
    11,
  );
  assert.equal(
    report.delivery.analysisEvidence?.eventOverview?.lifetimeVolumeUsd,
    88513,
  );
  assert.equal(
    report.delivery.analysisEvidence?.eventOverview?.winningOption,
    "26°C",
  );
  assert.deepEqual(
    report.delivery.marketAnalysis?.[0].marketDetails,
    historicalMarket.market.marketDetails,
  );
  const outcome = report.delivery.marketAnalysis?.[0].outcomes[0];
  assert.equal(outcome?.changeCents, 20);
  assert.equal(outcome?.observedVolumeUsdc, 60);
  assert.equal(outcome?.coverageLimited, true);
  assert.deepEqual(await runDefi(report.task), report.delivery);
  assert.equal(fetch.mock.callCount(), 4);

  process.env.SOCIAL_FETCH_API_KEY = "test-metadata-key";
  const liveLink = await previewDefi(
    defiRequest.parse({
      kind: "polymarket-market",
      analysis: "goldsky-market/1",
      title: "Polymarket Market Analysis",
      eventSlug: "example-event",
      marketSlug: "example-market",
    }),
  );
  assert.equal(liveLink.delivery.kind, "polymarket-market");
  assert.deepEqual(liveLink.delivery.analysisEvidence?.eventOverview, {
    lifetimeVolumeUsd: 45678.9,
    winningOption: "Winning option",
    optionCount: 2,
    options: [
      {
        label: "Will the example happen?",
        winningOutcome: "No",
        lifetimeVolumeUsd: 12345.67,
      },
      {
        label: "Winning option",
        winningOutcome: "Yes",
        lifetimeVolumeUsd: 23456.78,
      },
    ],
  });
  assert.equal(liveLink.delivery.marketAnalysis?.length, 1);
  assert.equal(
    liveLink.delivery.analysisEvidence?.metadataSource,
    "Social Fetch",
  );
  assert.equal(
    liveLink.delivery.marketAnalysis?.[0].resolutionSource,
    "Official results",
  );
  assert.deepEqual(liveLink.delivery.marketAnalysis?.[0].marketDetails, {
    status: "resolved",
    winningOutcome: "No",
    lifetimeVolumeUsd: 12345.67,
    scheduledEndAt: null,
    closedAt: "2026-04-05T12:00:00.000Z",
  });
  assert.deepEqual(await runDefi(liveLink.task), liveLink.delivery);
  assert.equal(fetch.mock.callCount(), 7);

  const wideReport = await previewDefi(
    defiRequest.parse({
      kind: "polymarket-market",
      analysis: "goldsky-market/1",
      title: "Polymarket Market Analysis",
      eventSlug: "wide-event",
    }),
  );
  assert.equal(wideReport.delivery.kind, "polymarket-market");
  const wideEvidence = wideReport.delivery.analysisEvidence;
  assert.equal(wideEvidence?.metadataSource, "Polymarket Gamma");
  assert.equal(wideEvidence?.eventOverview?.optionCount, 6);
  assert.equal(wideEvidence?.eventOverview?.options.length, 6);
  assert.equal(wideEvidence?.eventOverview?.lifetimeVolumeUsd, 88513.42);
  assert.equal(wideEvidence?.eventOverview?.winningOption, "Option 6");
  assert.deepEqual(
    wideReport.delivery.marketAnalysis?.map((market) => market.slug),
    ["wide-option-2", "wide-option-3", "wide-option-4", "wide-option-5"],
  );
  assert.deepEqual(await runDefi(wideReport.task), wideReport.delivery);
});

test("agent profiles keep listings grouped by specialty and operator", () => {
  const service = (
    id: string,
    kind: Service["kind"],
    operator: string,
    active = true,
  ): Service => ({
    id,
    kind,
    owner_id: operator,
    wallet: operator,
    name: id,
    description: "Sample listing",
    active,
  });
  const agents = marketplaceAgents([
    service("redeemable", "polymarket-redeemable", wallet),
    service("paused", "polymarket-market", wallet, false),
    service("wallet", "polymarket", wallet),
    service("other-wallet", "polymarket", implementation),
    service("aave", "aave", wallet),
  ]);
  assert.deepEqual(
    agents.map((agent) => agent.services.map((entry) => entry.id)),
    [["wallet", "redeemable"], ["other-wallet"], ["aave"]],
  );
  assert.equal(new Set(agents.map((agent) => agent.id)).size, 3);

  const registered = {
    id: "profile",
    owner_id: wallet,
    name: "My specialist",
    description: "Named operator profile",
  };
  const assigned = marketplaceAgents(
    [
      { ...service("wallet", "polymarket", wallet), agent_id: registered.id },
      { ...service("aave", "aave", wallet), agent_id: registered.id },
      {
        ...service("paused", "polymarket-market", wallet, false),
        agent_id: registered.id,
      },
      service("other-wallet", "polymarket", implementation),
    ],
    [registered],
  );
  assert.deepEqual(
    assigned.map((agent) => [
      agent.name,
      agent.services.map((entry) => entry.id),
    ]),
    [
      ["My specialist", ["wallet", "aave"]],
      ["Polymarket Agent", ["other-wallet"]],
    ],
  );
});

test("chain reports pin their source and reproduce proxy controls and stress scenarios", async (t) => {
  const blockHash = `0x${"b".repeat(64)}`;
  const account = new Interface([
    "function getUserAccountData(address) view returns (uint256,uint256,uint256,uint256,uint256,uint256)",
  ]);
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, request: RequestInit) => {
      const { method, params } = JSON.parse(String(request.body));
      if (method === "eth_getBlockByNumber") {
        assert.ok(["latest", "0x2a"].includes(params[0]));
        return Response.json({ result: { number: "0x2a", hash: blockHash } });
      }
      if (method === "eth_chainId") return Response.json({ result: "0x1" });
      assert.equal(params.at(-1), "0x2a");
      if (method === "eth_getCode") return Response.json({ result: "0x6000" });
      if (method === "eth_getStorageAt") {
        return Response.json({
          result: zeroPadValue(
            params[1] === id("org.zeppelinos.proxy.implementation")
              ? implementation
              : "0x00",
            32,
          ),
        });
      }
      if (
        String(params[0].data).startsWith(
          account.getFunction("getUserAccountData")!.selector,
        )
      ) {
        const result = account.encodeFunctionResult("getUserAccountData", [
          15000000000n,
          10000000000n,
          0n,
          8000n,
          0n,
          1200000000000000000n,
        ]);
        return Response.json({ result });
      }
      return Response.json({ result: "0x" });
    },
  );
  const contract = await previewDefi(
    defiRequest.parse({
      kind: "contract-security",
      title: "Security report",
      network: "ethereum",
      address: wallet,
    }),
  );
  assert.equal(contract.delivery.kind, "contract-security");
  assert.equal(contract.delivery.proxyImplementationAddress, implementation);
  assert.equal(contract.delivery.proxyStandard, "legacy-zeppelinos");
  assert.equal(contract.delivery.reportedMinterAddress, null);
  assert.deepEqual(await runDefi(contract.task), contract.delivery);

  const aave = await previewDefi(
    defiRequest.parse({
      kind: "aave",
      title: "Stress test",
      network: "ethereum",
      address: wallet,
    }),
  );
  assert.equal(aave.delivery.kind, "aave");
  assert.equal(aave.delivery.debtValueUsd, "100.0");
  assert.deepEqual(
    aave.delivery.scenarios.map((scenario) => [
      scenario.healthFactor,
      scenario.belowLiquidationThreshold,
    ]),
    [
      ["1.14", false],
      ["1.08", false],
      ["0.96", true],
    ],
  );
  assert.deepEqual(await runDefi(aave.task), aave.delivery);
});
