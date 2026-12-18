"use client";

import { useState } from "react";
import { api, type Run } from "@/lib/api";

export default function RetryRunButton({ runId, onQueued }: { runId: number; onQueued: (run: Run) => void }) {
  const [pending, setPending] = useState(false);
  const [queued, setQueued] = useState(false);
  const [error, setError] = useState("");

  async function retry() {
    setPending(true);
    setError("");
    try {
      const run = await api.retryRun(runId);
      setQueued(true);
      onQueued(run);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button type="button" aria-label={`Retry run #${runId}`} disabled={pending || queued} onClick={retry}>
        {queued ? "Queued" : pending ? "Queueing…" : "Retry"}
      </button>
      {error && <p className="badt" role="alert">{error}</p>}
    </>
  );
}
