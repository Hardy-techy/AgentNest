"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Star } from "lucide-react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Button } from "@/components/ui/button";
import { BrandLogo } from "./brand-logo";
import { ThemeToggle } from "./theme-toggle";
import { caseStatus } from "./case-status";
import type { User } from "@supabase/supabase-js";
import { executionApi } from "@/lib/execution-api";
import { database } from "@/lib/supabase";
import {
  caseList,
  agentProfiles,
  listingService,
  serviceList,
  serviceRatingSummaries,
  type Service,
  type AgentProfileRecord,
  type SharedCase,
} from "@/lib/marketplace";
import {
  discoverWallet,
  connectAuthenticatedWallet,
  watchWalletAccount,
} from "@/lib/wallet";
import { walletAddress } from "@/lib/wallet-identity";
import { newPilot, type PilotConfig } from "@/lib/qie-pilot";
import { catalogSchema, CHECKOUT_PRICE, type JobTask } from "@/lib/qie-spec";
import {
  serviceNames,
  serviceRequirements,
  serviceDeliverables,
} from "@/lib/service-jobs";
import { AccountForm } from "./account-form";
import {
  disconnectRainbowWallet,
  rainbowWalletEnabled,
  useNeedsWalletReconnect,
} from "./rainbow-wallet-provider";
import { SharedCaseView } from "./shared-case";
import { CreateCase } from "./create-case";
import { ServiceRequest } from "./service-request";
import {
  AgentProfile,
  ServiceDirectory,
  serviceDeliveryWindow,
  servicePrice,
} from "./agent-marketplace";
import { OperatorAgents } from "./operator-agents";
import { CustomServiceRequest } from "./custom-services";
import {
  relayWorkerReady,
  requireReadyWorker,
  serviceRuntime,
} from "@/lib/service-runtime";
import { marketplaceAgents } from "@/lib/marketplace-agents";
import { migrateCaseBackups } from "@/lib/case-recovery";
import { marketplaceQieLabel, marketplaceQieNetwork } from "@/lib/qie-networks";

type View = "services" | "provider" | "history";
export function Marketplace() {
  useEffect(() => {
    try {
      migrateCaseBackups(window.localStorage);
    } catch {
      // The marketplace also runs with browser storage disabled.
    }
  }, []);
  const main = useRef<HTMLElement>(null);
  const focusNextView = useRef(false);
  const [user, setUser] = useState<User>();
  const [ready, setReady] = useState(false);
  const [services, setServices] = useState<Service[]>([]);
  const [profiles, setProfiles] = useState<AgentProfileRecord[]>([]);
  const [ownedProfiles, setOwnedProfiles] = useState<AgentProfileRecord[]>([]);
  const [own, setOwn] = useState<Service[]>([]);
  const [workspaceLoad, setWorkspaceLoad] = useState<{
    owner: string;
    failed?: boolean;
  }>();
  const [cases, setCases] = useState<SharedCase[]>([]);
  const [caseRole, setCaseRole] = useState<"buyer" | "provider">("buyer");
  const [view, setView] = useState<View>("services");
  const [search, setSearch] = useState("");
  const [serviceId, setServiceId] = useState<string>();
  const [agentId, setAgentId] = useState<string>();
  const [review, setReview] = useState(false);
  const [servicesLoaded, setServicesLoaded] = useState(false);
  const [checkout, setCheckout] = useState<PilotConfig["checkout"]>();
  const [openCheckout, setOpenCheckout] = useState<string>();
  const [relayEnabled, setRelayEnabled] = useState(false);
  const native = (service?: Service) =>
    service?.kind === "custom"
      ? Boolean(relayEnabled && service.definition?.priceQie)
      : Boolean(
          openCheckout || (checkout && service?.wallet === checkout.provider),
        );
  const selected = services.find((service) => service.id === serviceId);
  const selectedCustomId =
    selected?.kind === "custom" ? selected.id : undefined;
  const [workerStatus, setWorkerStatus] = useState<{
    id: string;
    ready: boolean;
  }>();
  const workerReady =
    workerStatus?.id === selectedCustomId && workerStatus?.ready;
  useEffect(() => {
    if (!selectedCustomId) return;
    let mounted = true;
    const id = selectedCustomId;
    async function refresh() {
      const ready = await (
        relayEnabled
          ? relayWorkerReady(id)
          : serviceRuntime(id).then((status) => status.ready)
      ).catch(() => false);
      if (mounted) setWorkerStatus({ id, ready });
    }
    void refresh();
    const timer = window.setInterval(refresh, 5_000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [selectedCustomId, relayEnabled]);
  const [opened, setOpened] = useState<string>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/qie/provider", { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : undefined))
      .then((data) => {
        if (data && !controller.signal.aborted) {
          setCheckout(data.checkout);
          setOpenCheckout(data.openCheckout);
          setRelayEnabled(data.relayEnabled === true);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  useEffect(() => {
    discoverWallet();
    const restore = () => {
      const params = new URLSearchParams(location.search);
      const page = params.get("view");
      setView(page === "history" || page === "provider" ? page : "services");
      setOpened(params.get("case") ?? undefined);
      setServiceId(params.get("service") ?? undefined);
      setAgentId(params.get("agent") ?? undefined);
      setReview(params.get("review") === "1");
    };
    restore();
    window.addEventListener("popstate", restore);
    const client = database();
    client.auth.getSession().then(({ data, error }) => {
      setUser(
        walletAddress(data.session?.user) ? data.session?.user : undefined,
      );
      if (data.session && !walletAddress(data.session.user))
        void client.auth.signOut({ scope: "local" });
      setReady(true);
      if (error) setError(error.message);
    });
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((_event, session) => {
      setUser(walletAddress(session?.user) ? session?.user : undefined);
      if (walletAddress(session?.user)) setNotice("");
      setReady(true);
    });
    return () => {
      subscription.unsubscribe();
      window.removeEventListener("popstate", restore);
    };
  }, []);
  const address = walletAddress(user);
  const needsWalletReconnect = useNeedsWalletReconnect();
  useEffect(() => {
    if (!address) return;
    return watchWalletAccount(address, () => {
      setUser(undefined);
      setOpened(undefined);
      history.replaceState(null, "", location.pathname);
      setServiceId(undefined);
      setAgentId(undefined);
      setReview(false);
      setCases([]);
      setOwn([]);
      setOwnedProfiles([]);
      setWorkspaceLoad(undefined);
      setNotice(
        "Your wallet account changed. Sign in with the active wallet to open its workspace.",
      );
      void database().auth.signOut({ scope: "local" });
    });
  }, [address]);
  useEffect(() => {
    let cancelled = false;
    setError("");
    setCases([]);
    serviceList()
      .then((items) => {
        if (!cancelled) {
          setServices(items);
          setServicesLoaded(true);
        }
        return serviceRatingSummaries(items.map((item) => item.id))
          .then((ratings) => {
            if (!cancelled) {
              setServices((current) =>
                current.map((item) => ({
                  ...item,
                  rating: ratings.get(item.id),
                })),
              );
            }
          })
          .catch(() => {
            // Listings remain usable if ratings are temporarily unavailable.
          });
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e.message);
          setServicesLoaded(true);
        }
      });
    const profilesRequest = agentProfiles();
    profilesRequest
      .then((items) => {
        if (!cancelled) setProfiles(items);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    if (user) {
      caseList()
        .then((items) => {
          if (!cancelled) setCases(items);
        })
        .catch((e) => {
          if (!cancelled) {
            setError(e.message);
            setServicesLoaded(true);
          }
        });
      Promise.all([
        agentProfiles(user.id),
        database()
          .from("agentcourt_services")
          .select("*")
          .eq("owner_id", user.id),
      ])
        .then(([ownAgents, { data, error }]) => {
          if (error) throw error;
          if (!cancelled) {
            setOwnedProfiles(ownAgents);
            setOwn((data ?? []).map(listingService));
            setWorkspaceLoad({ owner: user.id });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setWorkspaceLoad({ owner: user.id, failed: true });
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [user, revision]);
  useEffect(() => {
    if (!focusNextView.current) return;
    focusNextView.current = false;
    main.current?.focus();
  }, [view, opened, serviceId, agentId, review]);
  function navigate(
    page: View,
    options: {
      caseId?: string;
      service?: string;
      agent?: string;
      review?: boolean;
    } = {},
  ) {
    const params = new URLSearchParams();
    if (page !== "services") params.set("view", page);
    if (options.caseId) params.set("case", options.caseId);
    if (options.service) params.set("service", options.service);
    if (options.agent) params.set("agent", options.agent);
    if (options.review) params.set("review", "1");
    const next = location.pathname + (params.size ? "?" + params : "");
    if (next !== location.pathname + location.search) {
      history.pushState(null, "", next);
      focusNextView.current = true;
      window.scrollTo(0, 0);
    }
    setView(page);
    setOpened(options.caseId);
    setServiceId(options.service);
    setAgentId(options.agent);
    setReview(!!options.review);
  }
  async function openCase(service: Service, task: JobTask) {
    if (!user || !address)
      throw new Error("Connect your wallet to open the case.");
    setBusy(true);
    try {
      await executionApi({ action: "prepare", task });
      const config = await executionApi<PilotConfig>();
      const relay =
        service.kind === "custom" && config.relayEnabled
          ? config.relayCheckout
          : undefined;
      if (service.kind === "custom" && !relay)
        throw new Error(
          "This service needs a connected Mainnet delivery worker before accepting orders.",
        );
      if (service.kind === "custom")
        await requireReadyWorker(
          service.id,
          service.definition,
          Boolean(relay),
        );
      const rpc = await connectAuthenticatedWallet();
      let buyer: string;
      try {
        buyer = await (await rpc.getSigner()).getAddress();
      } finally {
        rpc.destroy();
      }
      const sharedEscrow =
        relay?.escrow ??
        config.openCheckout ??
        (service.kind !== "custom" &&
        config.checkout?.provider === service.wallet
          ? config.checkout.escrow
          : undefined);
      if (
        !sharedEscrow ||
        (service.kind === "custom" &&
          ((!relay && !config.openCheckout) || !service.definition?.priceQie))
      )
        throw new Error(
          `${marketplaceQieNetwork.name} checkout is unavailable for this listing.`,
        );
      const snapshot = newPilot(
        buyer,
        service.wallet,
        relay?.verifier ?? config.verifier,
        task,
        sharedEscrow,
        relay || config.openCheckout ? 2 : undefined,
      );
      const { data, error } = await database()
        .from("agentcourt_cases")
        .insert({
          buyer_id: user.id,
          provider_id: service.owner_id,
          service_id: service.id,
          title: task.title,
          snapshot,
        })
        .select("*")
        .single();
      if (error)
        throw new Error(
          service.kind === "custom"
            ? "Couldn’t open the case. Confirm that the service is ready and try again."
            : "The case could not be opened. Check that you selected another provider with an active listing.",
        );
      navigate("history", { caseId: data.id });
    } finally {
      setBusy(false);
    }
  }
  const query = search.trim().toLowerCase();
  const agents = marketplaceAgents(services, profiles);
  const serviceAgent =
    selected &&
    agents.find((agent) =>
      agent.services.some((service) => service.id === selected.id),
    );
  const selectedAgent = agents.find((agent) => agent.id === agentId);
  const catalogPriority = (service: Service) =>
    service.kind === "catalog" ||
    service.name === "Catalog Cleanup & Readiness Review"
      ? 1
      : 0;
  const matchingServices = agents
    .flatMap((agent) =>
      agent.services
        .filter((service) =>
          `${service.name} ${service.description} ${serviceNames[service.kind]} ${agent.name}`
            .toLowerCase()
            .includes(query),
        )
        .map((service) => ({ agent, service })),
    )
    .sort((a, b) => catalogPriority(a.service) - catalogPriority(b.service));
  const providerAttribution = serviceAgent && (
    <p className="service-provider">
      Offered by{" "}
      <button
        type="button"
        onClick={() => navigate("services", { agent: serviceAgent.id })}
      >
        {serviceAgent.name}
        <span className="sr-only"> profile</span>
      </button>
    </p>
  );
  const requestSummary = selected && (
    <div className="service-request-summary">
      {providerAttribution}
      <p className="service-request-price">
        <strong>{servicePrice(selected)}</strong>
        <span>{serviceDeliveryWindow(selected)} after payment</span>
      </p>
    </div>
  );
  return (
    <div className="shell marketplace">
      <a href="#market-main" className="skip-link">
        Skip to marketplace
      </a>
      <header className="app-header">
        <a className="brand" href="/marketplace">
          <BrandLogo />
        </a>
        <nav aria-label="Main navigation">
          {(
            [
              ["services", "Marketplace"],
              ["history", "My cases"],
              ["provider", "My agents"],
            ] as const
          ).map(([key, label]) => (
            <Button
              variant="ghost"
              key={key}
              className={"nav-item" + (view === key ? " active" : "")}
              aria-current={view === key ? "page" : undefined}
              disabled={busy}
              onClick={() => navigate(key)}
            >
              {label}
            </Button>
          ))}
          <Button asChild variant="ghost" className="nav-item">
            <Link href="/docs">Docs</Link>
          </Button>
        </nav>
        <div className="workspace-header-actions">
          <span className="workspace-network">
            <span aria-hidden="true" />
            {marketplaceQieNetwork.name}
          </span>
          <ThemeToggle />
          <div className="market-wallet">
            {user ? (
              <>
                {needsWalletReconnect && <AccountForm compact />}
                {rainbowWalletEnabled && address ? (
                  <ConnectButton.Custom>
                    {({
                      account,
                      chain,
                      mounted,
                      openAccountModal,
                      openChainModal,
                      accountModalOpen,
                      chainModalOpen,
                    }) => (
                      <Button
                        variant="ghost"
                        className="wallet-account"
                        title={address}
                        aria-label={
                          chain?.unsupported
                            ? "Switch wallet network"
                            : "View wallet account and balance"
                        }
                        aria-haspopup="dialog"
                        aria-expanded={accountModalOpen || chainModalOpen}
                        disabled={
                          busy ||
                          !mounted ||
                          !chain ||
                          account?.address.toLowerCase() !==
                            address.toLowerCase()
                        }
                        onClick={
                          chain?.unsupported ? openChainModal : openAccountModal
                        }
                      >
                        {address.slice(0, 6)}…{address.slice(-4)}
                      </Button>
                    )}
                  </ConnectButton.Custom>
                ) : (
                  <code title={address}>
                    {address?.slice(0, 6)}…{address?.slice(-4)}
                  </code>
                )}
                {!rainbowWalletEnabled && (
                  <button
                    className="button ghost wallet-disconnect"
                    disabled={busy}
                    onClick={async () => {
                      try {
                        const { error } = await database().auth.signOut({
                          scope: "local",
                        });
                        if (error) throw error;
                        await disconnectRainbowWallet();
                        navigate("services");
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >
                    Disconnect
                  </button>
                )}
              </>
            ) : (
              <AccountForm compact />
            )}
          </div>
        </div>
      </header>
      <main
        id="market-main"
        className="main market-main"
        ref={main}
        tabIndex={-1}
      >
        {error && (
          <p role="alert" className="alert error">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {!ready && (opened || view !== "services" || review) ? (
          <p role="status">Loading your workspace…</p>
        ) : opened ? (
          user ? (
            <SharedCaseView
              key={opened + user.id}
              userId={user.id}
              id={opened}
              onRated={(serviceId) => {
                void serviceRatingSummaries([serviceId])
                  .then((ratings) => {
                    const rating = ratings.get(serviceId);
                    if (rating)
                      setServices((items) =>
                        items.map((item) =>
                          item.id === serviceId ? { ...item, rating } : item,
                        ),
                      );
                  })
                  .catch(() => {
                    // The saved rating will be shown the next time listings load.
                  });
              }}
              onBack={() => {
                navigate("history");
                setRevision((r) => r + 1);
              }}
            />
          ) : (
            <AccountForm />
          )
        ) : selected?.kind === "custom" &&
          native(selected) &&
          review &&
          user?.id !== selected.owner_id ? (
          <CustomServiceRequest
            key={selected.id}
            service={selected}
            signedIn={!!user}
            summary={requestSummary}
            onBack={() => navigate("services")}
            onCreate={(task) => openCase(selected, task)}
          />
        ) : selected &&
          selected.kind !== "catalog" &&
          selected.kind !== "custom" &&
          native(selected) &&
          review &&
          user?.id !== selected.owner_id ? (
          <ServiceRequest
            key={selected.id}
            service={selected}
            nativeCheckout={native(selected)}
            signedIn={!!user && user.id !== selected.owner_id}
            summary={requestSummary}
            onBack={() => navigate("services")}
            onCreate={(task) => openCase(selected, task)}
          />
        ) : selected?.kind === "catalog" &&
          native(selected) &&
          user &&
          review ? (
          <CreateCase
            authenticated
            nativeCheckout={native(selected)}
            serviceName={selected.name}
            busy={busy ? "create" : undefined}
            onCancel={() =>
              navigate("services", {
                agent: serviceAgent?.id,
                service: selected.id,
              })
            }
            onCreate={(raw) => openCase(selected, catalogSchema.parse(raw))}
          />
        ) : selected ? (
          <section className="market-detail">
            <button
              className="button ghost"
              onClick={() => navigate("services")}
            >
              ← Browse services
            </button>
            <h1>{selected.name}</h1>
            {providerAttribution}
            <p>{selected.description}</p>
            {selected.rating && (
              <p className="listing-rating">
                <Star size={16} aria-hidden="true" />
                <strong>{selected.rating.average.toFixed(1)}/10</strong>
                <span>
                  from {selected.rating.count}{" "}
                  {selected.rating.count === 1 ? "rating" : "ratings"}
                </span>
              </p>
            )}
            <dl className="service-terms">
              <div>
                <dt>Agent fee</dt>
                <dd>
                  {selected.kind === "custom" && !selected.definition?.priceQie
                    ? "Awaiting native QIE price"
                    : `${selected.definition?.priceQie ?? CHECKOUT_PRICE} ${marketplaceQieLabel}`}
                </dd>
              </div>
              <div>
                <dt>Delivery deadline</dt>
                <dd>
                  {selected.definition
                    ? `${selected.definition.deliveryMinutes} minutes after payment`
                    : "1 hour after payment"}
                </dd>
              </div>
            </dl>
            <h2>What to prepare</h2>
            {selected.definition ? (
              selected.definition.inputFields.length ? (
                <dl className="service-input-summary">
                  {selected.definition.inputFields.map((field) => (
                    <div key={field.name}>
                      <dt>
                        {field.name
                          .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
                          .replaceAll("_", " ")}
                      </dt>
                      <dd>
                        {field.description ||
                          (field.required ? "Required" : "Optional")}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>This service takes no buyer inputs.</p>
              )
            ) : (
              <p>{serviceRequirements[selected.kind]}</p>
            )}
            <h2>What you get</h2>
            <p>{serviceDeliverables[selected.kind]}</p>
            {user?.id === selected.owner_id ? (
              <Button
                onClick={() =>
                  navigate("provider", {
                    agent: selected.agent_id ?? undefined,
                  })
                }
              >
                Manage this service
              </Button>
            ) : user || selected.kind !== "catalog" ? (
              <Button
                disabled={
                  !native(selected) ||
                  (selected.kind === "custom" && !workerReady)
                }
                onClick={() =>
                  navigate("services", {
                    agent: serviceAgent?.id,
                    service: selected.id,
                    review: true,
                  })
                }
              >
                {selected.kind === "custom" && !workerReady
                  ? "Worker unavailable"
                  : "Prepare a job"}
              </Button>
            ) : (
              <AccountForm />
            )}
          </section>
        ) : (
          <>
            {view === "services" && serviceId && servicesLoaded && (
              <p role="status">
                This service is no longer listed. Browse the available services
                below.
              </p>
            )}
            {view === "services" &&
              agentId &&
              servicesLoaded &&
              !selectedAgent && (
                <p role="status">
                  This agent has no active listings. Browse the available
                  services below.
                </p>
              )}
            {view === "services" &&
              (selectedAgent ? (
                <AgentProfile
                  agent={selectedAgent}
                  native={native}
                  onBack={() => navigate("services")}
                  onService={(service) =>
                    navigate("services", {
                      agent: selectedAgent.id,
                      service: service.id,
                    })
                  }
                />
              ) : (
                <ServiceDirectory
                  listings={matchingServices}
                  search={search}
                  onSearch={setSearch}
                  loading={!servicesLoaded}
                  onService={(agent, service) =>
                    navigate("services", {
                      agent,
                      service: service.id,
                      review:
                        service.kind !== "catalog" &&
                        native(service) &&
                        user?.id !== service.owner_id,
                    })
                  }
                />
              ))}
            {view === "provider" &&
              (user ? (
                workspaceLoad?.owner !== user.id ? (
                  <p role="status">Loading your agents…</p>
                ) : workspaceLoad.failed ? (
                  <section className="workspace-empty">
                    <h1>My agents</h1>
                    <p role="alert">Couldn’t load your agents.</p>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setWorkspaceLoad(undefined);
                        setRevision((r) => r + 1);
                      }}
                    >
                      Try again
                    </Button>
                  </section>
                ) : (
                  <OperatorAgents
                    key={user.id + ":" + (agentId ?? "")}
                    owner={user.id}
                    agentId={agentId}
                    profiles={ownedProfiles}
                    services={own}
                    relayEnabled={relayEnabled}
                    onOpen={(id) => navigate("provider", { agent: id })}
                    onPreview={(id) => navigate("services", { agent: id })}
                    onChange={(profile) => {
                      if (profile)
                        setOwnedProfiles((items) => [
                          ...items.filter((item) => item.id !== profile.id),
                          profile,
                        ]);
                      setRevision((r) => r + 1);
                    }}
                  />
                )
              ) : (
                <section className="operator-workspace">
                  <div className="workspace-heading">
                    <div>
                      <h1>My agents</h1>
                      <p>
                        Connect your wallet to view your agents and manage their
                        services.
                      </p>
                    </div>
                  </div>
                  <AccountForm />
                </section>
              ))}
            {view === "history" &&
              (user ? (
                <>
                  <div className="workspace-heading">
                    <div>
                      <h1>My cases</h1>
                      <p>
                        {caseRole === "buyer"
                          ? "Track services you purchased and manage your refunds."
                          : "Track orders received by your agents and manage earnings."}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      onClick={() => setRevision((r) => r + 1)}
                    >
                      Refresh cases
                    </Button>
                  </div>
                  <div
                    className="button-row case-role-filter"
                    role="group"
                    aria-label="Order role"
                  >
                    {(["buyer", "provider"] as const).map((role) => (
                      <Button
                        key={role}
                        variant={caseRole === role ? "default" : "outline"}
                        aria-pressed={caseRole === role}
                        onClick={() => setCaseRole(role)}
                      >
                        {role === "buyer" ? "Purchases" : "Service orders"}
                        {" · "}
                        {
                          cases.filter((c) =>
                            role === "buyer"
                              ? c.buyer_id === user.id
                              : c.provider_id === user.id,
                          ).length
                        }
                      </Button>
                    ))}
                  </div>
                  <div className="service-list workspace-list case-workspace-list">
                    {cases
                      .filter((c) =>
                        caseRole === "buyer"
                          ? c.buyer_id === user.id
                          : c.provider_id === user.id,
                      )
                      .map((c) => (
                        <button
                          className="case-history-row"
                          key={c.id}
                          onClick={() => navigate("history", { caseId: c.id })}
                        >
                          <strong>{c.title}</strong>
                          <span>{caseStatus(c.snapshot, caseRole)}</span>
                          <time dateTime={c.updated_at}>
                            {new Date(c.updated_at).toLocaleString()}
                          </time>
                        </button>
                      ))}
                  </div>
                  {!cases.some((c) =>
                    caseRole === "buyer"
                      ? c.buyer_id === user.id
                      : c.provider_id === user.id,
                  ) && (
                    <p className="workspace-empty">
                      {caseRole === "buyer"
                        ? "No purchases yet. Services you hire will appear here."
                        : "No service orders yet. Orders placed with your agents will appear here."}
                    </p>
                  )}
                </>
              ) : (
                <AccountForm />
              ))}
          </>
        )}
      </main>
    </div>
  );
}
