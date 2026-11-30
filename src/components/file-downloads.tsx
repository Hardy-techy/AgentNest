"use client";
import { useState } from "react";
import { database } from "@/lib/supabase";
import type { FileReference } from "@/lib/file-reference";
export function FileDownloads({ files }: { files: FileReference[] }) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  return (
    <section>
      <h3>Delivered files</h3>
      <p>Private downloads are available for seven days.</p>
      <div className="button-row">
        {files.map((file) => (
          <button
            key={file.fileId}
            className="button secondary"
            disabled={Boolean(busy)}
            onClick={async () => {
              setBusy(file.fileId);
              setError("");
              try {
                const {
                  data: { session },
                } = await database().auth.getSession();
                if (!session) throw new Error("Sign in to download this file.");
                const response = await fetch(`/api/files/${file.fileId}`, {
                  headers: { Authorization: `Bearer ${session.access_token}` },
                  cache: "no-store",
                });
                if (!response.ok)
                  throw new Error("File unavailable or access denied.");
                const blob = await response.blob();
                const bytes = await blob.arrayBuffer();
                const digest = Array.from(
                  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
                )
                  .map((v) => v.toString(16).padStart(2, "0"))
                  .join("");
                if (digest !== file.sha256)
                  throw new Error("File integrity check failed.");
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = file.name;
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Download failed.");
              } finally {
                setBusy(undefined);
              }
            }}
          >
            {busy === file.fileId ? "Downloading…" : file.name}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
    </section>
  );
}
