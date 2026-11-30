"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function DocsCodeBlock({
  code,
  children,
}: {
  code: string;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="docs-code">
      <div className="docs-code-actions">
        <span role="status">
          {status === "failed" ? "Select the text to copy it manually." : ""}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void copy()}
          aria-label={status === "copied" ? "Code copied" : "Copy code"}
        >
          {status === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}
