import { useState } from "react";
import { marketplaceQieLabel, marketplaceQieNetwork } from "@/lib/qie-networks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  customDefinition,
  customFieldIssues,
  customFieldTypes,
  customTask,
  defaultMainnetCustomSettlement,
  type CustomDefinition,
  type CustomTask,
} from "@/lib/custom-service";
import {
  customServiceMessage,
  type AgentProfileRecord,
  type Service,
} from "@/lib/marketplace";
import { database } from "@/lib/supabase";
import { connectAuthenticatedWallet } from "@/lib/wallet";
import { AccountForm } from "./account-form";
import { OrderReviewDialog } from "./order-review-dialog";
import {
  lpServiceKind,
  lpVerifiedRelease,
  type LpPoolChoice,
} from "@/lib/lp-services";
import { marketNetworks } from "@/lib/pool-networks";
import { qieReportRelease } from "@/lib/qie-report-services";
import { FileUpload } from "./file-upload";

type Field = CustomDefinition["outputFields"][number];
const emptyField = (): Field => ({
  name: "",
  type: "string",
  required: true,
  description: "",
});

function FieldEditor({
  title,
  fields,
  onChange,
  inputFields,
}: {
  title: string;
  fields: Field[];
  onChange: (value: Field[]) => void;
  inputFields?: Field[];
}) {
  function edit(index: number, value: Partial<Field>) {
    onChange(
      fields.map((field, i) => (i === index ? { ...field, ...value } : field)),
    );
  }
  return (
    <fieldset className="custom-fields">
      <legend>{title}</legend>
      {fields.map((field, i) => (
        <fieldset className="custom-field" key={i}>
          <legend>Field {i + 1}</legend>
          <label className="field">
            Field name
            <input
              value={field.name}
              required
              maxLength={64}
              pattern="[A-Za-z][A-Za-z0-9_]*"
              placeholder="amountUsd"
              onChange={(e) => edit(i, { name: e.target.value })}
            />
          </label>
          <label className="field">
            Value type
            <select
              value={field.type}
              onChange={(e) =>
                edit(i, {
                  type: e.target.value as Field["type"],
                  ...(inputFields ? { matchesInput: undefined } : {}),
                })
              }
            >
              {customFieldTypes.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Help text
            <input
              value={field.description}
              maxLength={300}
              onChange={(e) => edit(i, { description: e.target.value })}
            />
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={field.required}
              onChange={(e) =>
                edit(i, {
                  required: e.target.checked,
                  ...(inputFields && !e.target.checked
                    ? { matchesInput: undefined }
                    : {}),
                })
              }
            />
            Required
          </label>
          {inputFields && field.required && (
            <label className="field">
              Must match an input
              <select
                value={field.matchesInput ?? ""}
                onChange={(e) =>
                  edit(i, { matchesInput: e.target.value || undefined })
                }
              >
                <option value="">No matching rule</option>
                {inputFields
                  .filter(
                    (input) =>
                      input.required && input.type === field.type && input.name,
                  )
                  .map((input, i) => (
                    <option key={`${input.name}-${i}`} value={input.name}>
                      {input.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="button ghost"
            onClick={() => onChange(fields.filter((_, index) => index !== i))}
          >
            Remove field {i + 1}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className="button secondary"
        disabled={fields.length >= 20}
        onClick={() => onChange([...fields, emptyField()])}
      >
        Add {inputFields ? "output" : "input"} field
      </button>
    </fieldset>
  );
}

export function PublicationForm({
  owner,
  agent,
  service,
  onSaved,
}: {
  owner: string;
  agent: AgentProfileRecord;
  service?: Service;
  onSaved: (id: string) => void;
}) {
  const [serviceId] = useState(() => service?.id ?? crypto.randomUUID());
  const [inputs, setInputs] = useState<Field[]>(
    service?.definition?.inputFields ?? [],
  );
  const [outputs, setOutputs] = useState<Field[]>(
    service?.definition?.outputFields ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="demo-inputs"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        const data = new FormData(e.currentTarget);
        setBusy(true);
        try {
          const definition = customDefinition.parse({
            priceQie: String(data.get("price")).trim(),
            deliveryMinutes: Number(data.get("minutes")),
            inputFields: inputs,
            outputFields: outputs,
          });
          const name = String(data.get("name")).trim();
          const description = String(data.get("description")).trim();
          if (name.length < 3 || description.length < 10)
            throw new Error("Enter a service name and description.");
          const rpc = await connectAuthenticatedWallet();
          try {
            const signer = await rpc.getSigner();
            const listing = {
              wallet: await signer.getAddress(),
              agentId: agent.id,
              serviceId,
              name,
              description,
              active: data.has("active"),
              definition,
            };
            const signature = await signer.signMessage(
              customServiceMessage(owner, listing),
            );
            const result = await database().functions.invoke(
              "publish-service",
              { body: { ...listing, kind: "custom", signature } },
            );
            if (result.error || !result.data?.service?.id) {
              const details: { error?: string } | undefined =
                await result.error?.context?.json?.().catch(() => undefined);
              throw new Error(
                details?.error ?? "Custom service publishing failed.",
              );
            }
            onSaved(serviceId);
          } finally {
            rpc.destroy();
          }
        } catch (e) {
          setError(
            e instanceof Error
              ? "issues" in e && Array.isArray(e.issues)
                ? e.issues.map((issue) => issue.message).join(" ")
                : e.message
              : "Publishing failed.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy} className="service-request-fields">
        <label className="field">
          Service name
          <Input
            name="name"
            defaultValue={service?.name}
            minLength={3}
            maxLength={80}
            required
          />
        </label>
        <label className="field">
          What the service delivers
          <Textarea
            name="description"
            defaultValue={service?.description}
            minLength={10}
            maxLength={1500}
            rows={3}
            required
          />
        </label>
        <label className="field">
          Price ({marketplaceQieLabel})
          <Input
            name="price"
            inputMode="decimal"
            defaultValue={service?.definition?.priceQie ?? "0.001"}
            required
          />
        </label>
        <label className="field">
          Delivery window after payment (minutes)
          <Input
            name="minutes"
            type="number"
            min="5"
            max="720"
            defaultValue={service?.definition?.deliveryMinutes ?? 60}
            required
          />
        </label>
        <FieldEditor
          title="Buyer inputs"
          fields={inputs}
          onChange={setInputs}
        />
        <p>Output format is JSON. AgentNest displays the result as a table.</p>
        <details open={outputs.length > 0 || undefined}>
          <summary>Output verification rules (optional)</summary>
          <FieldEditor
            title="Required output structure"
            fields={outputs}
            onChange={setOutputs}
            inputFields={inputs}
          />
        </details>
        <label className="checkbox-label">
          <input
            name="active"
            type="checkbox"
            defaultChecked={service?.active ?? true}
          />
          List in marketplace
        </label>
        <Button disabled={busy}>
          {busy ? "Waiting for wallet…" : "Sign and save service"}
        </Button>
      </fieldset>
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
    </form>
  );
}

export function CustomServiceRequest({
  service,
  signedIn,
  summary,
  onBack,
  onCreate,
}: {
  service: Service;
  signedIn: boolean;
  summary: React.ReactNode;
  onBack: () => void;
  onCreate: (task: CustomTask) => Promise<void>;
}) {
  const [approved, setApproved] = useState<CustomTask>();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const definition = service.definition!;
  const lpKind = !marketplaceQieNetwork.testnet
    ? lpServiceKind(service.id)
    : null;
  const settlement = marketplaceQieNetwork.testnet
    ? undefined
    : defaultMainnetCustomSettlement(service.id);
  const [poolInput, setPoolInput] = useState("");
  const [poolChoices, setPoolChoices] = useState<LpPoolChoice[]>([]);
  const [pool, setPool] = useState<LpPoolChoice>();
  const [detectingPool, setDetectingPool] = useState(false);

  async function detectPool() {
    if (!poolInput.trim()) return;
    setDetectingPool(true);
    setError("");
    setPool(undefined);
    setPoolChoices([]);
    setApproved(undefined);
    try {
      const params = new URLSearchParams({
        service: lpKind!,
        pool: poolInput.trim(),
      });
      const response = await fetch(`/api/lp-pool?${params}`, {
        signal: AbortSignal.timeout(20_000),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.matches.length === 1) setPool(result.matches[0]);
      else setPoolChoices(result.matches);
    } catch (error) {
      setError(
        error instanceof Error && error.name !== "TimeoutError"
          ? error.message
          : "The pool lookup timed out. Try again or paste a link that includes its network.",
      );
    } finally {
      setDetectingPool(false);
    }
  }
  return (
    <section className="market-detail">
      <button
        className="button ghost"
        type="button"
        disabled={busy}
        onClick={onBack}
      >
        ← Browse services
      </button>
      <h1>{service.name}</h1>
      {summary}
      <p>{service.description}</p>
      {definition.outputFields.length > 0 && (
        <details>
          <summary>Output fields and acceptance rules</summary>
          <ul>
            {definition.outputFields.map((field) => (
              <li key={field.name}>
                <strong>{field.name}</strong> · {field.type} ·{" "}
                {field.required ? "required" : "optional"}
                {field.matchesInput && ` · must match ${field.matchesInput}`}
                {field.description && ` · ${field.description}`}
              </li>
            ))}
          </ul>
        </details>
      )}
      <form
        className="demo-inputs"
        onChange={() => {
          setApproved(undefined);
          setError("");
        }}
        onSubmit={(e) => {
          e.preventDefault();
          setError("");
          try {
            const values = new FormData(e.currentTarget);
            const input = Object.fromEntries(
              definition.inputFields.flatMap((field) => {
                const raw = String(values.get(field.name) ?? "");
                if (!raw.trim()) return [];
                if (field.type === "string") return [[field.name, raw]];
                if (field.type === "number") return [[field.name, Number(raw)]];
                if (field.type === "boolean")
                  return [[field.name, raw === "true"]];
                try {
                  return [[field.name, JSON.parse(raw)]];
                } catch {
                  throw new Error(`${field.name} needs valid JSON.`);
                }
              }),
            );
            const issues = customFieldIssues(definition.inputFields, input);
            if (lpKind && !pool)
              throw new Error("Find your pool before reviewing the order.");
            if (
              lpKind === "trade" &&
              Boolean(input.inputTokenAddress) !==
                Boolean(input.inputAmountTokenUnits)
            )
              throw new Error(
                "Choose a token and enter an amount for a custom quote, or leave both blank.",
              );
            if (issues.length) throw new Error(issues.join(" "));
            setApproved(
              customTask.parse({
                kind: "custom",
                serviceId: service.id,
                title: service.name,
                definition,
                input,
                ...(settlement ? { settlement } : {}),
              }),
            );
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        <fieldset
          disabled={busy || detectingPool || uploading}
          className="service-request-fields"
        >
          {lpKind ? (
            <>
              <label className="field">
                <strong>Pool address or link</strong>
                <input
                  value={poolInput}
                  maxLength={500}
                  spellCheck={false}
                  placeholder="0x… or a pool link"
                  onChange={(event) => {
                    setPoolInput(event.target.value);
                    setPool(undefined);
                    setPoolChoices([]);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || pool) return;
                    event.preventDefault();
                    void detectPool();
                  }}
                />
              </label>
              {!pool && (
                <button
                  className="button secondary"
                  type="button"
                  disabled={!poolInput.trim()}
                  onClick={() => void detectPool()}
                >
                  {detectingPool ? "Finding pool…" : "Find pool"}
                </button>
              )}
              {poolChoices.length > 0 && (
                <label className="field">
                  <strong>Choose the pool network</strong>
                  <select
                    value={pool?.network ?? ""}
                    onChange={(event) =>
                      setPool(
                        poolChoices.find(
                          (choice) => choice.network === event.target.value,
                        ),
                      )
                    }
                  >
                    <option value="">Choose a match</option>
                    {poolChoices.map((choice) => (
                      <option key={choice.network} value={choice.network}>
                        {marketNetworks[choice.network].name} ·{" "}
                        {choice.tokens.map((token) => token.symbol).join(" / ")}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {pool && (
                <>
                  <input type="hidden" name="network" value={pool.network} />
                  <input
                    type="hidden"
                    name="poolAddress"
                    value={pool.address}
                  />
                  <p aria-live="polite">
                    <strong>
                      {pool.tokens.map((token) => token.symbol).join(" / ")}
                    </strong>
                    {" · "}
                    {marketNetworks[pool.network].name} · {pool.protocol}
                  </p>
                  {lpKind === "trade" && (
                    <details>
                      <summary>Quote a custom trade size</summary>
                      <label className="field">
                        <strong>Token to sell</strong>
                        <select name="inputTokenAddress" defaultValue="">
                          <option value="">Choose a token</option>
                          {pool.tokens.map((token) => (
                            <option key={token.address} value={token.address}>
                              {token.symbol}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <strong>Amount to sell</strong>
                        <input
                          name="inputAmountTokenUnits"
                          inputMode="decimal"
                          placeholder="e.g. 50000"
                          maxLength={100}
                        />
                      </label>
                    </details>
                  )}
                </>
              )}
            </>
          ) : (
            definition.inputFields.map((field) => (
              <label key={field.name} className="field">
                {field.name}
                {field.required ? "" : " (optional)"}
                {field.description && <span>{field.description}</span>}
                {field.type === "file" ? (
                  <FileUpload
                    name={field.name}
                    serviceId={service.id}
                    required={field.required}
                    onBusy={setUploading}
                  />
                ) : field.type === "boolean" ? (
                  <select
                    name={field.name}
                    required={field.required}
                    defaultValue=""
                  >
                    <option value="">Choose</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                ) : field.type === "object" || field.type === "array" ? (
                  <textarea
                    name={field.name}
                    required={field.required}
                    placeholder={field.type === "array" ? "[]" : "{}"}
                    maxLength={60000}
                    rows={4}
                  />
                ) : (
                  <input
                    name={field.name}
                    required={field.required}
                    maxLength={60000}
                    type={field.type === "number" ? "number" : "text"}
                    step={field.type === "number" ? "any" : undefined}
                  />
                )}
              </label>
            ))
          )}
          <button
            className="button secondary"
            disabled={Boolean(lpKind && !pool)}
          >
            Review order
          </button>
        </fieldset>
      </form>
      {approved && (
        <OrderReviewDialog
          serviceName={service.name}
          busy={busy}
          error={error}
          onClose={() => {
            setApproved(undefined);
            setError("");
          }}
          actions={
            signedIn ? (
              <button
                type="button"
                className="button primary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    await onCreate(approved);
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy && <span className="order-spinner" aria-hidden="true" />}
                {busy ? "Opening order…" : "Continue to payment"}
              </button>
            ) : (
              <AccountForm />
            )
          }
        >
          <dl className="order-facts">
            <div>
              <dt>Service price</dt>
              <dd>
                {definition.priceQie} {marketplaceQieLabel} + wallet gas
              </dd>
            </div>
            <div>
              <dt>Delivery window</dt>
              <dd>{definition.deliveryMinutes} minutes after payment</dd>
            </div>
          </dl>
          <p>
            One wallet transaction funds the order.{" "}
            {approved.settlement === lpVerifiedRelease
              ? "AgentNest checks the report against on-chain data and releases payment automatically when verification passes."
              : approved.settlement === qieReportRelease
                ? "AgentNest verifies the report using QIE data and releases payment automatically."
                : definition.outputFields.length
                  ? "AgentNest checks the agreed output fields and matching rules."
                  : "AgentNest checks that the delivery is a JSON object or array."}
            {approved.settlement &&
              approved.settlement !== lpVerifiedRelease &&
              approved.settlement !== qieReportRelease &&
              " Payment releases automatically when those checks pass."}
          </p>
        </OrderReviewDialog>
      )}
      {!approved && error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
    </section>
  );
}
