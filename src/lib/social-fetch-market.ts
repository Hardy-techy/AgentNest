import { PublicHttpError } from "./public-http-error";
import { z } from "zod";

const responseSchema = z.object({
  data: z.object({
    lookupStatus: z.enum(["found", "not_found"]),
    event: z
      .object({
        slug: z.string(),
        title: z.string().min(1),
        negRisk: z.boolean().optional(),
        volume: z
          .object({ total: z.union([z.string(), z.number()]).nullish() })
          .nullish(),
        resolutionSource: z.string().nullish(),
        markets: z.array(
          z.object({
            slug: z.string(),
            question: z.string(),
            groupTitle: z.string().nullish(),
            eventSlug: z.string().nullish(),
            status: z.enum(["open", "closed", "inactive"]),
            winningOutcome: z.string().nullish(),
            volume: z
              .object({
                total: z.union([z.string(), z.number()]).nullish(),
              })
              .nullish(),
            endsAt: z.string().nullish(),
            closedAt: z.string().nullish(),
            resolution: z
              .object({
                source: z.string().nullish(),
                umaStatus: z.string().nullish(),
              })
              .nullish(),
            outcomes: z.array(
              z.object({
                name: z.string(),
                tokenId: z.string().nullable(),
              }),
            ),
          }),
        ),
      })
      .nullish(),
  }),
});

export async function socialFetchMarketEvent(eventSlug: string, key: string) {
  const url = `https://api.socialfetch.dev/v1/polymarket/events/${encodeURIComponent(eventSlug)}`;
  const response = await fetch(url, {
    headers: { "x-api-key": key },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  }).catch(() => {
    throw new PublicHttpError(
      "The market catalog could not be reached. Try again before opening an order.",
    );
  });
  if (!response.ok)
    throw new PublicHttpError(
      `The market catalog is unavailable (HTTP ${response.status}).`,
    );
  const parsed = responseSchema.safeParse(
    await response.json().catch(() => null),
  );
  if (!parsed.success)
    throw new PublicHttpError(
      "The market catalog returned an unreadable event.",
    );
  const { lookupStatus, event } = parsed.data.data;
  if (lookupStatus !== "found" || !event || event.slug !== eventSlug)
    throw new PublicHttpError(
      "The market catalog could not verify this event link.",
    );
  return {
    title: event.title,
    negRisk: event.negRisk,
    volume: event.volume?.total,
    markets: event.markets
      .filter((market) => !market.eventSlug || market.eventSlug === eventSlug)
      .map((market) => ({
        slug: market.slug,
        question: market.question,
        groupItemTitle: market.groupTitle,
        closed: market.status === "closed",
        active: market.status === "open",
        endDate: market.closedAt ?? market.endsAt,
        scheduledEndDate: market.endsAt,
        closedTime: market.closedAt,
        umaResolutionStatus: market.resolution?.umaStatus,
        winningOutcome: market.winningOutcome,
        volume: market.volume?.total,
        outcomePrices: undefined,
        resolutionSource: market.resolution?.source ?? event.resolutionSource,
        clobTokenIds: market.outcomes.map((outcome) => outcome.tokenId),
        outcomes: market.outcomes.map((outcome) => outcome.name),
      })),
  };
}
