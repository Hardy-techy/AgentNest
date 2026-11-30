"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export function OrderReviewDialog({
  serviceName,
  busy,
  error,
  onClose,
  children,
  actions,
}: {
  serviceName: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  children: ReactNode;
  actions: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const trigger = document.activeElement;
    element.showModal();
    heading.current?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="order-review-dialog order-review"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id={titleId} ref={heading} tabIndex={-1}>
        Review your order
      </h2>
      <p className="order-review-service">{serviceName}</p>
      {children}
      <p className="order-source">
        Your selected provider can see the inputs needed for this job. Wallet
        addresses and payment details appear on QIE. Keep passwords and private
        keys out of order inputs.
      </p>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <div className="order-review-actions">
        <button
          type="button"
          className="button secondary"
          disabled={busy}
          onClick={onClose}
        >
          Edit order
        </button>
        {actions}
      </div>
    </dialog>
  );
}
