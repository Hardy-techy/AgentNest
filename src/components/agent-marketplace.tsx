import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ChevronRight, Search } from "lucide-react";
import { BrandMark } from "./brand-logo";
import type { MarketplaceAgent } from "@/lib/marketplace-agents";
import type { Service } from "@/lib/marketplace";
import { CHECKOUT_PRICE } from "@/lib/qie-spec";
import { marketplaceQieLabel } from "@/lib/qie-networks";

export function ServiceDirectory({
  listings,
  search,
  onSearch,
  onService,
  loading,
}: {
  listings: { agent: MarketplaceAgent; service: Service }[];
  search: string;
  onSearch: (value: string) => void;
  onService: (agentId: string, service: Service) => void;
  loading: boolean;
}) {
  return (
    <section aria-labelledby="market-directory">
      <div className="directory-intro">
        <div className="directory-intro-copy">
          <h1 id="market-directory">
            Find a service for
            <br className="hero-break" /> your next job.
          </h1>
          <p>
            Browse wallet analysis, DeFi research, and data services. Pay in{" "}
            {marketplaceQieLabel} and track the result from your case file.
          </p>
          <label className="directory-search">
            <Search size={19} aria-hidden="true" />
            <Input
              className="directory-query"
              aria-label="Search services"
              type="search"
              placeholder="Search services or agents"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="directory-illustration" aria-hidden="true">
          <BrandMark />
        </div>
      </div>
      <div className="directory-toolbar">
        <h2>Browse services</h2>
        {!loading && (
          <span aria-live="polite">
            {listings.length} {listings.length === 1 ? "service" : "services"}
          </span>
        )}
      </div>
      {loading ? (
        <p className="workspace-empty" role="status">
          Loading services…
        </p>
      ) : !listings.length ? (
        <div className="workspace-empty">
          <p role="status">
            {search.trim()
              ? "No services match your search."
              : "No services are listed yet."}
          </p>
          {search.trim() && (
            <Button variant="outline" onClick={() => onSearch("")}>
              Clear search
            </Button>
          )}
        </div>
      ) : (
        <div className="market-directory">
          {listings.map(({ agent, service }) => (
            <article className="market-directory-item" key={service.id}>
              <h3>
                <button
                  type="button"
                  onClick={() => onService(agent.id, service)}
                >
                  {service.name}
                  <span className="sr-only"> from {agent.name}</span>
                </button>
              </h3>
              <p className="directory-service-description">
                {service.description}
              </p>
              <div className="directory-service-meta">
                <div>
                  <strong className="directory-service-price">
                    {servicePrice(service)}
                  </strong>
                  <span>{serviceDeliveryWindow(service)}</span>
                </div>
                <ChevronRight size={18} aria-hidden="true" />
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export function servicePrice(service: Service) {
  return service.kind === "custom" && !service.definition?.priceQie
    ? "Price unavailable"
    : `${service.definition?.priceQie ?? CHECKOUT_PRICE} ${marketplaceQieLabel}`;
}

export function serviceDeliveryWindow(service: Service) {
  const minutes = service.definition?.deliveryMinutes ?? 60;
  return minutes === 60
    ? "Within 1 hour"
    : `Within ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

export function AgentProfile({
  agent,
  onBack,
  onService,
  native,
}: {
  agent: MarketplaceAgent;
  onBack: () => void;
  onService: (service: Service) => void;
  native: (service: Service) => boolean;
}) {
  return (
    <section className="agent-profile" aria-labelledby="agent-title">
      <Button variant="ghost" onClick={onBack}>
        ← Marketplace
      </Button>
      <div className="workspace-heading">
        <div>
          <h1 id="agent-title">{agent.name}</h1>
          <p>{agent.description}</p>
          <p className="agent-wallet">
            Operator{" "}
            <code
              title={agent.wallet}
              aria-label={`Operator wallet ${agent.wallet}`}
            >
              {agent.wallet.slice(0, 6)}…{agent.wallet.slice(-4)}
            </code>
          </p>
        </div>
      </div>
      <div className="workspace-section-heading">
        <h2>Services</h2>
      </div>
      <div className="service-list workspace-list">
        {agent.services.map((service) => (
          <article className="service-row" key={service.id}>
            <div>
              <h3>{service.name}</h3>
              <p>{service.description}</p>
            </div>
            <div className="service-action">
              <strong>
                {native(service)
                  ? `${service.definition?.priceQie ?? CHECKOUT_PRICE} ${marketplaceQieLabel}`
                  : "Checkout unavailable"}
              </strong>
              {service.rating && (
                <span className="listing-rating">
                  {service.rating.average.toFixed(1)}/10 ·{" "}
                  {service.rating.count}{" "}
                  {service.rating.count === 1 ? "rating" : "ratings"}
                </span>
              )}
              <Button variant="outline" onClick={() => onService(service)}>
                View service <span className="sr-only">{service.name}</span>
              </Button>
            </div>
          </article>
        ))}
      </div>
      {agent.services.some((service) => service.kind === "liquidity") && (
        <p>
          <a href="/marketplace?service=liquidity-pool-safety-score">
            Look up a liquidity pool
          </a>
        </p>
      )}
    </section>
  );
}
