"use client";
import { useState } from "react";
import { database } from "@/lib/supabase";
import {
  fileReference,
  MAX_UPLOAD_BYTES,
  type FileReference,
} from "@/lib/file-reference";

export function FileUpload({
  name,
  serviceId,
  required,
  onBusy,
}: {
  name: string;
  serviceId: string;
  required: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const [file, setFile] = useState<FileReference>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <span className="file-upload">
      <input
        type="hidden"
        name={name}
        value={file ? JSON.stringify(file) : ""}
      />
      <input
        type="file"
        accept=".csv,.xlsx"
        required={required && !file}
        disabled={busy}
        aria-label={`${name} spreadsheet upload`}
        onChange={async (event) => {
          const selected = event.currentTarget.files?.[0];
          const previousFile = file;
          setFile(undefined);
          setError("");
          if (!selected) return;
          if (selected.size > MAX_UPLOAD_BYTES) {
            setError("Maximum file size is 1 MB.");
            return;
          }
          if (!/\.(csv|xlsx)$/i.test(selected.name)) {
            setError("Choose a CSV or .xlsx file.");
            return;
          }
          setBusy(true);
          onBusy(true);
          try {
            const {
              data: { session },
            } = await database().auth.getSession();
            if (!session)
              throw new Error(
                "Connect and sign in with your wallet before uploading.",
              );
            if (previousFile)
              await fetch(`/api/files/${previousFile.fileId}`, {
                method: "DELETE",
                headers: { Authorization: `Bearer ${session.access_token}` },
              });
            const response = await fetch(
              `/api/files?serviceId=${encodeURIComponent(serviceId)}`,
              {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${session.access_token}`,
                  "x-file-name": encodeURIComponent(selected.name),
                  "Content-Type": "application/octet-stream",
                },
                body: selected,
              },
            );
            const data = await response.json();
            if (!response.ok) throw new Error(data.error ?? "Upload failed.");
            setFile(fileReference.parse(data.file));
          } catch (e) {
            setError(e instanceof Error ? e.message : "Upload failed.");
          } finally {
            setBusy(false);
            onBusy(false);
          }
        }}
      />
      <span className="muted">
        One CSV or Excel (.xlsx) · 1 MB maximum · 10,000 rows · 40 columns. One
        worksheet, values only. Downloads expire after seven days.
      </span>
      <span aria-live="polite">
        {busy
          ? "Checking and uploading…"
          : file
            ? `${file.name} · ${file.rows.toLocaleString()} rows · ${file.columns} columns · ready`
            : ""}
      </span>
      {error && (
        <span role="alert" className="alert error">
          {error}
        </span>
      )}
    </span>
  );
}
