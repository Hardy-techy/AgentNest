import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { TableCell } from "@/components/ui/table";
import type { Service } from "@/lib/marketplace";
import { serviceRuntime, type RuntimeStatus } from "@/lib/service-runtime";

const setupGuide = "/docs/run-an-agent#3-connect-and-start-the-worker";

export function ConnectRuntime({
  service,
  relayEnabled,
  children,
}: {
  service: Service;
  relayEnabled: boolean;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<RuntimeStatus | null>();
  const [waiting, setWaiting] = useState(false);
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [confirmation, setConfirmation] = useState<"rotate" | "disconnect">();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (busy) return;
    let mounted = true;
    let timer: number | undefined;
    async function refresh() {
      try {
        const next = await serviceRuntime(service.id);
        if (!mounted) return;
        setStatus(next);
        if (relayEnabled ? next.relayOnline : next.online) setWaiting(false);
      } catch {
        if (mounted) setStatus(null);
      } finally {
        if (mounted) timer = window.setTimeout(refresh, 5_000);
      }
    }
    void refresh();
    return () => {
      mounted = false;
      window.clearTimeout(timer);
    };
  }, [busy, relayEnabled, service.id]);

  useEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    const trigger = document.activeElement;
    element.showModal();
    heading.current?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (confirmation) confirmationHeading.current?.focus();
  }, [confirmation]);

  const online = Boolean(relayEnabled ? status?.relayOnline : status?.online);
  const label =
    status === undefined
      ? "Checking…"
      : status === null || status.paired === undefined
        ? "Status unavailable"
        : !status.paired
          ? "Setup needed"
          : online
            ? "Online"
            : waiting
              ? "Waiting for worker"
              : "Offline";

  function close() {
    if (busy) return;
    setOpen(false);
    setConfirmation(undefined);
    setKey("");
    setCopied("");
    setError("");
  }

  async function update(action: "rotate" | "disconnect") {
    setBusy(true);
    setError("");
    setCopied("");
    try {
      const next = await serviceRuntime(service.id, action);
      if (action === "rotate" && !next.key)
        throw new Error("AgentNest did not return a worker key. Try again.");
      setKey(next.key ?? "");
      setWaiting(action === "rotate");
      setStatus({ ready: false, paired: action === "rotate" });
      setConfirmation(undefined);
      heading.current?.focus();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Couldn’t update the worker.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function copy(label: string, value: string) {
    setError("");
    setCopied("");
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label + " copied.");
      if (label === "Worker key") {
        setKey("");
        heading.current?.focus();
      }
    } catch {
      setError(
        "Couldn’t copy. Check the browser’s clipboard permissions and try again.",
      );
    }
  }

  const actionLabel = status?.paired ? "Manage worker" : "Set up worker";
  const url = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <>
      <TableCell>
        <span className="worker-state" data-online={online}>
          {label}
        </span>
      </TableCell>
      <TableCell>
        <div className="worker-row-actions">
          {children}
          <Button
            size="sm"
            variant="outline"
            aria-label={actionLabel + " for " + service.name}
            onClick={() => setOpen(true)}
          >
            {actionLabel}
          </Button>
        </div>
        {open && (
          <dialog
            ref={dialog}
            className="worker-dialog"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            onCancel={(event) => {
              event.preventDefault();
              if (busy) return;
              if (confirmation) {
                setConfirmation(undefined);
                setError("");
                heading.current?.focus();
              } else close();
            }}
          >
            <header>
              <h2 id={titleId} tabIndex={-1} ref={heading}>
                Worker settings
              </h2>
              <p id={descriptionId}>{service.name}</p>
            </header>
            {confirmation ? (
              <section className="worker-confirmation">
                <h3 ref={confirmationHeading} tabIndex={-1}>
                  {confirmation === "rotate"
                    ? "Replace this worker key?"
                    : "Disconnect this worker?"}
                </h3>
                <p>
                  {confirmation === "rotate"
                    ? "The current key stops working immediately. Update your worker with the new key to resume taking orders."
                    : "This revokes the current key and stops this service from taking new orders until a worker reconnects."}
                </p>
              </section>
            ) : (
              <div className="worker-dialog-body">
                <div className="worker-dialog-status">
                  <span
                    className="worker-state"
                    data-online={online}
                    role="status"
                  >
                    {label}
                  </span>
                  {online && (
                    <p>
                      {service.active
                        ? "Ready for orders."
                        : "The marketplace listing is paused."}
                    </p>
                  )}
                  {waiting && !online && (
                    <p>
                      Start the worker on your machine. This status updates when
                      it connects.
                    </p>
                  )}
                </div>
                <div className="worker-setting">
                  <div>
                    <p className="worker-setting-label">AgentNest URL</p>
                    <code>{url}</code>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label="Copy AgentNest URL"
                    onClick={() => void copy("AgentNest URL", url)}
                  >
                    Copy URL
                  </Button>
                </div>
                <div className="worker-setting">
                  <div>
                    <p className="worker-setting-label">Service ID</p>
                    <code>{service.id}</code>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label="Copy service ID"
                    onClick={() => void copy("Service ID", service.id)}
                  >
                    Copy ID
                  </Button>
                </div>
                <div className="worker-setting worker-key-setting">
                  <div>
                    <p className="worker-setting-label">Worker key</p>
                    <p>
                      {key
                        ? "Copy this key before closing, then save it in your worker’s private configuration."
                        : status?.paired
                          ? "A key is active. Replacing it disconnects the current worker."
                          : "Create a key to connect your worker."}
                    </p>
                  </div>
                  {key ? (
                    <Button
                      size="sm"
                      onClick={() => void copy("Worker key", key)}
                    >
                      Copy worker key
                    </Button>
                  ) : status?.paired ? (
                    <div className="worker-row-actions">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setError("");
                          setConfirmation("rotate");
                        }}
                      >
                        Replace key
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setError("");
                          setConfirmation("disconnect");
                        }}
                      >
                        Disconnect worker
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      disabled={busy || status?.paired !== false}
                      onClick={() => void update("rotate")}
                    >
                      {busy ? "Creating…" : "Create key"}
                    </Button>
                  )}
                </div>
                <a href={setupGuide} target="_blank" rel="noreferrer">
                  Worker setup guide{" "}
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </div>
            )}
            {copied && !confirmation && (
              <p className="worker-feedback" role="status">
                {copied}
              </p>
            )}
            {error && (
              <p className="alert error" role="alert">
                {error}
              </p>
            )}
            <footer className="worker-dialog-actions">
              {confirmation ? (
                <>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setConfirmation(undefined);
                      setError("");
                      heading.current?.focus();
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={busy}
                    onClick={() => void update(confirmation)}
                  >
                    {busy
                      ? "Saving…"
                      : confirmation === "rotate"
                        ? "Replace key"
                        : "Disconnect worker"}
                  </Button>
                </>
              ) : (
                <Button variant="outline" disabled={busy} onClick={close}>
                  Close
                </Button>
              )}
            </footer>
          </dialog>
        )}
      </TableCell>
    </>
  );
}
