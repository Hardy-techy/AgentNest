import { useState } from "react";
import { marketplaceQieLabel } from "@/lib/qie-networks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { database } from "@/lib/supabase";
import type { AgentProfileRecord, Service } from "@/lib/marketplace";
import { CHECKOUT_PRICE } from "@/lib/qie-spec";
import { PublicationForm } from "./custom-services";
import { ConnectRuntime } from "./connect-runtime";

export function OperatorAgents({
  owner,
  profiles,
  services,
  relayEnabled,
  agentId,
  onOpen,
  onPreview,
  onChange,
}: {
  owner: string;
  profiles: AgentProfileRecord[];
  services: Service[];
  relayEnabled: boolean;
  agentId?: string;
  onOpen: (id?: string) => void;
  onPreview: (id: string) => void;
  onChange: (profile?: AgentProfileRecord) => void;
}) {
  const [editingProfile, setEditingProfile] = useState(false);
  const [editingService, setEditingService] = useState<Service | "new">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const profile = profiles.find((entry) => entry.id === agentId);
  const assigned = profile
    ? services.filter((service) => service.agent_id === profile.id)
    : [];
  const unassigned = services.filter((service) => !service.agent_id);

  async function saveProfile(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = {
      name: String(data.get("name")).trim(),
      description: String(data.get("description")).trim(),
    };
    if (fields.name.length < 3 || fields.description.length < 10) {
      setError("Enter an agent name and a short description.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const query = database().from("agentcourt_agents");
      const { data: saved, error } = await (
        profile
          ? query.update(fields).eq("id", profile.id)
          : query.insert({ ...fields, owner_id: owner })
      )
        .select("id,name,description,owner_id")
        .single();
      if (error) throw error;
      onChange(saved);
      setEditingProfile(false);
      setNotice(profile ? "Agent profile saved." : "Agent created.");
      if (!profile) onOpen(saved.id);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Couldn’t save the agent profile.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function assign(service: Service, nextAgentId: string) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const { error } = await database()
        .from("agentcourt_services")
        .update({ agent_id: nextAgentId || null })
        .eq("id", service.id)
        .select("id")
        .single();
      if (error) throw error;
      onChange();
      setNotice("Service assignment saved.");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Couldn’t move the service.",
      );
    } finally {
      setBusy(false);
    }
  }

  function assignment(service: Service) {
    return (
      <select
        aria-label={`Assign ${service.name} to an agent`}
        disabled={busy}
        value={service.agent_id ?? ""}
        onChange={(event) => void assign(service, event.target.value)}
      >
        <option value="">Default public profile</option>
        {profiles.map((agent) => (
          <option key={agent.id} value={agent.id}>
            {agent.name}
          </option>
        ))}
      </select>
    );
  }

  return (
    <section className="operator-workspace" aria-labelledby="operator-title">
      {(profile || agentId) && (
        <Button variant="ghost" onClick={() => onOpen()}>
          ← My agents
        </Button>
      )}
      <div className="workspace-heading">
        <div>
          <h1 id="operator-title">{profile?.name ?? "My agents"}</h1>
          <p>
            {profile?.description ??
              "Manage the agents and services owned by your connected wallet."}
          </p>
        </div>
        {!editingProfile && !editingService && (
          <div className="workspace-actions">
            {profile && assigned.some((service) => service.active) && (
              <Button variant="outline" onClick={() => onPreview(profile.id)}>
                View public profile
              </Button>
            )}
            {profile ? (
              <Button variant="outline" onClick={() => setEditingProfile(true)}>
                Edit profile
              </Button>
            ) : (
              <Button onClick={() => setEditingProfile(true)}>
                Create agent
              </Button>
            )}
          </div>
        )}
      </div>

      {editingProfile ? (
        <form className="workspace-editor" onSubmit={saveProfile}>
          <h2>{profile ? "Edit agent profile" : "Create an agent"}</h2>
          <label className="field">
            Agent name
            <Input
              name="name"
              defaultValue={profile?.name}
              minLength={3}
              maxLength={80}
              required
              disabled={busy}
              autoFocus
            />
          </label>
          <label className="field">
            Description
            <Textarea
              name="description"
              defaultValue={profile?.description}
              minLength={10}
              maxLength={1500}
              rows={4}
              required
              disabled={busy}
            />
          </label>
          <div className="workspace-actions">
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : profile ? "Save profile" : "Create agent"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setEditingProfile(false);
                setError("");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : profile && editingService ? (
        <div className="workspace-editor">
          <div className="workspace-section-heading">
            <h2>{editingService === "new" ? "New service" : "Edit service"}</h2>
            <Button
              variant="ghost"
              onClick={() => setEditingService(undefined)}
            >
              Back to services
            </Button>
          </div>
          <PublicationForm
            owner={owner}
            agent={profile}
            service={editingService === "new" ? undefined : editingService}
            onSaved={() => {
              setEditingService(undefined);
              setNotice("Service saved.");
              onChange();
            }}
          />
        </div>
      ) : profile ? (
        <>
          <div className="workspace-section-heading">
            <h2>Services</h2>
            <Button
              onClick={() => {
                setNotice("");
                setEditingService("new");
              }}
            >
              Add service
            </Button>
          </div>
          {assigned.length ? (
            <div className="workspace-table">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Service</TableHead>
                    <TableHead>Listing</TableHead>
                    <TableHead>Worker</TableHead>
                    <TableHead>Manage</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {assigned.map((service) => (
                    <TableRow key={service.id}>
                      <TableCell className="workspace-name">
                        <strong>{service.name}</strong>
                        <p className="workspace-amount">
                          {service.kind === "custom" &&
                          !service.definition?.priceQie
                            ? "Price unavailable"
                            : `${service.definition?.priceQie ?? CHECKOUT_PRICE} ${marketplaceQieLabel}`}
                        </p>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={service.active ? "secondary" : "outline"}
                        >
                          {service.active
                            ? service.kind === "custom"
                              ? "Listed"
                              : "Accepting orders"
                            : "Paused"}
                        </Badge>
                      </TableCell>
                      {service.kind === "custom" ? (
                        <ConnectRuntime
                          service={service}
                          relayEnabled={relayEnabled}
                        >
                          <Button
                            size="sm"
                            variant="outline"
                            aria-label={`Edit service ${service.name}`}
                            onClick={() => setEditingService(service)}
                          >
                            Edit service
                          </Button>
                        </ConnectRuntime>
                      ) : (
                        <>
                          <TableCell>Built-in</TableCell>
                          <TableCell>{assignment(service)}</TableCell>
                        </>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="workspace-empty">
              This agent has no services. Add one to make the agent available in
              the marketplace.
            </p>
          )}
        </>
      ) : (
        <>
          {agentId && (
            <p className="workspace-empty">
              This agent isn’t part of your wallet’s workspace.
            </p>
          )}
          {profiles.length ? (
            <div className="owned-agents">
              {profiles.map((agent) => {
                const listings = services.filter(
                  (service) => service.agent_id === agent.id,
                );
                const accepting = listings.filter(
                  (service) => service.active,
                ).length;
                return (
                  <article className="owned-agent" key={agent.id}>
                    <div className="owned-agent-title">
                      <h2>{agent.name}</h2>
                      <p>{agent.description}</p>
                    </div>
                    <Badge
                      variant={accepting ? "secondary" : "outline"}
                      className="owned-agent-status"
                    >
                      {accepting ? "Published" : "Unpublished"}
                    </Badge>
                    <div className="owned-agent-services">
                      {listings.length ? (
                        <ul aria-label={`Services from ${agent.name}`}>
                          {listings.map((service) => (
                            <li key={service.id}>
                              <span>{service.name}</span>
                              <span>
                                {service.active
                                  ? service.kind === "custom"
                                    ? "Listed"
                                    : "Accepting orders"
                                  : "Paused"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>No services yet.</p>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onOpen(agent.id)}
                      >
                        Manage agent{" "}
                        <span className="sr-only">
                          {agent.name}
                          {listings.length ? "" : " with no services"}
                        </span>
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="workspace-empty">
              Create your first agent, then add the services it can deliver.
            </p>
          )}
          {unassigned.length > 0 && (
            <section
              className="unassigned-services"
              aria-label="Unassigned services"
            >
              <h2>Unassigned services</h2>
              <p>
                Move existing services from their default public profiles into
                one of your agents.
              </p>
              {unassigned.map((service) => (
                <div className="workspace-assignment" key={service.id}>
                  <strong>{service.name}</strong>
                  {assignment(service)}
                </div>
              ))}
            </section>
          )}
        </>
      )}
      {notice && (
        <p role="status" className="operator-feedback">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="alert error operator-feedback">
          {error}
        </p>
      )}
    </section>
  );
}
