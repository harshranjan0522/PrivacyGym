"use client";

import { useEffect, useState } from "react";
import PageIntro from "@/components/PageIntro";
import { api, type Provider } from "@/lib/api";
import KeySetup from "./KeySetup";

export default function ProvidersPage() {
  const [list, setList] = useState<Provider[] | null>(null);
  const [err, setErr] = useState("");
  const [configuring, setConfiguring] = useState(false);
  useEffect(() => {
    api.providers().then((data) => setList(data.providers)).catch((e) => setErr(e.message));
  }, []);

  return (
    <>
      <PageIntro title="Model providers" action={<button type="button" className="primary" aria-expanded={configuring}
        aria-controls={configuring ? "configure-key" : undefined} onClick={() => setConfiguring((open) => !open)}>
        {configuring ? "Close key setup" : "Configure new API key"}
      </button>}>
        Browse free-tier text models available through the server’s configured API keys and models installed in local Ollama.
      </PageIntro>
      {configuring && <KeySetup onSaved={(provider) => {
        setErr("");
        setList((previous) => [...(previous ?? []).filter((item) => item.id !== provider.id), provider]
          .sort((a, b) => a.name.localeCompare(b.name)));
      }} />}
      {err && <p className="err" role="alert">{err}</p>}
      {!list && !err && <p className="loading-state" role="status">Loading providers…</p>}
      {list?.length === 0 && (
        <section className="empty-state">
          <h2>No model providers configured</h2>
          <p>Configure a free-tier API key or start Ollama with a local model.</p>
        </section>
      )}
      <div className="cards">
        {list?.map((provider) => (
          <article key={provider.id} className="panel provider-card">
            <header>
              <h3>{provider.name}</h3>
              <span className={`pill ${provider.ready ? "done" : "failed"}`}>{provider.ready ? `${provider.models.length} models` : "Unavailable"}</span>
            </header>
            {provider.ready ? (
              <details className="more">
                <summary>View detected models</summary>
                <ul className="model-list" aria-label="Detected models">
                  {provider.models.map((model) => <li key={model}><code>{model.split("/").slice(1).join("/")}</code></li>)}
                </ul>
              </details>
            ) : <p className="err">{provider.issue}</p>}
            <div className="actions">
              <a className="btn" href={provider.key_url} target="_blank" rel="noreferrer">{provider.env ? "Provider portal" : "Download Ollama"} <span aria-hidden="true">↗</span></a>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
