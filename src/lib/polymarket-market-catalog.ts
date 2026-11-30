// Factual market identifiers from the published historical dataset.
// https://huggingface.co/datasets/SII-WANGZJ/Polymarket_data
export const historicalMarket = {
  eventSlug: "highest-temperature-in-shenzhen-on-april-5-2026",
  eventTitle: "Highest temperature in Shenzhen on April 5?",
  endDate: "2026-04-05T12:00:00Z",
  // The event and option volumes below are the rounded USD figures published
  // by Polymarket. The exact 27°C figure comes from the historical dataset.
  eventOverview: {
    lifetimeVolumeUsd: 88513,
    winningOption: "26°C",
    optionCount: 11,
    options: [
      { label: "20°C or below", winningOutcome: "No", lifetimeVolumeUsd: 3510 },
      { label: "21°C", winningOutcome: "No", lifetimeVolumeUsd: 4714 },
      { label: "22°C", winningOutcome: "No", lifetimeVolumeUsd: 4832 },
      { label: "23°C", winningOutcome: "No", lifetimeVolumeUsd: 4692 },
      { label: "24°C", winningOutcome: "No", lifetimeVolumeUsd: 12604 },
      { label: "25°C", winningOutcome: "No", lifetimeVolumeUsd: 13374 },
      { label: "26°C", winningOutcome: "Yes", lifetimeVolumeUsd: 14214 },
      { label: "27°C", winningOutcome: "No", lifetimeVolumeUsd: 11398 },
      { label: "28°C", winningOutcome: "No", lifetimeVolumeUsd: 5388 },
      { label: "29°C", winningOutcome: "No", lifetimeVolumeUsd: 8110 },
      {
        label: "30°C or higher",
        winningOutcome: "No",
        lifetimeVolumeUsd: 5677,
      },
    ],
  },
  market: {
    slug: "highest-temperature-in-shenzhen-on-april-5-2026-27c",
    question: "Will the highest temperature in Shenzhen be 27°C on April 5?",
    resolutionSource: null,
    marketDetails: {
      status: "resolved" as const,
      winningOutcome: "No",
      lifetimeVolumeUsd: 11398.267661,
      scheduledEndAt: "2026-04-05T12:00:00.000Z",
      closedAt: null,
    },
    outcomes: [
      {
        label: "Yes",
        tokenId:
          "93941259272492166690138291714450703883016087680372267614261974911995139227349",
      },
      {
        label: "No",
        tokenId:
          "4798067320021748419651758002116163119666459156477056391879875108396939223195",
      },
    ],
  },
};

export const historicalMarketLink = `https://polymarket.com/event/${historicalMarket.eventSlug}/${historicalMarket.market.slug}`;
