"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import Select from "@/components/Select";
import { api, type KeyProvider, type Provider } from "@/lib/api";

const KEY_PREFIXES = [
  ["AIza", "gemini"],
  ["gsk_", "groq"],
  ["sk-or-v1-", "openrouter"],
  ["cfut_", "cloudflare"],
  ["cfat_", "cloudflare"],
  ["nvapi-", "nvidia_nim"],
  ["sk-ant-", "anthropic"],
  ["cfk_", "cloudflare-global"],
] as const;

function recognizeKey(value: string) {
  const key = value.trim();
  if (!key) return "";
  return KEY_PREFIXES.find(([prefix]) => key.startsWith(prefix))?.[1] ?? "unknown";
}

export default function KeySetup({ onSaved }: { onSaved: (provider: Provider) => void }) {
  const [options, setOptions] = useState<KeyProvider[] | null>(null);
  const [keyType, setKeyType] = useState<ReturnType<typeof recognizeKey>>("");
  const [saved, setSaved] = useState<Provider | null>(null);
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const provider = options?.find((item) => item.id === keyType);

  let detectionMessage = "Paste a key to detect its provider automatically.";
  if (keyType === "anthropic") {
    detectionMessage = "Anthropic detected. This provider is unsupported.";
  } else if (keyType === "cloudflare-global") {
    detectionMessage = "Cloudflare Global API key detected. Use a scoped Workers AI token instead.";
  } else if (keyType === "unknown") {
    detectionMessage = "Unrecognized key format. Use a key with a recognizable prefix from a supported provider.";
  } else if (provider) {
    detectionMessage = provider.configured ? "Saving will replace this provider’s current key." : "Provider identified from the key format.";
  } else if (keyType) {
    detectionMessage = error || options ? "Provider setup is unavailable." : "Loading provider setup…";
  }

  useEffect(() => {
    let active = true;
    api.keyProviders().then((items) => {
      if (active) setOptions(items);
    }).catch((e) => {
      if (active) setError(e.message);
    });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!provider || busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = String(fields.get("api-key") ?? "").trim();
    const detected = recognizeKey(value);
    if (detected !== provider.id) {
      setKeyType(detected);
      setError("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { provider: result } = await api.configureKey({
        env: provider.env,
        value,
        account_id: fields.get("account-id")?.toString(),
        confirm_free: fields.has("confirm-free"),
      });
      form.reset();
      setKeyType("");
      setOptions((items) => items?.map((item) => item.id === result.id ? { ...item, configured: true } : item) ?? null);
      setSaved(result);
      setModel(result.models[0] ?? "");
      onSaved(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel key-setup" id="configure-key" aria-labelledby="key-setup-title">
      <h2 id="key-setup-title">Configure new API key</h2>
      {saved ? (
        <>
          <p className="note" role="status"><strong>{saved.name} key saved.</strong> {saved.models.length} compatible {saved.models.length === 1 ? "model" : "models"} found.</p>
          {saved.id === "nvidia_nim" && <p className="help">NVIDIA’s public catalog lists the hosted models. Inference access is checked when you run a benchmark.</p>}
          <div>
            <label htmlFor="configured-key-model">Detected model</label>
            <Select id="configured-key-model" value={model} onChange={setModel} searchable
              options={saved.models.map((value) => ({ value, label: value.slice(value.indexOf("/") + 1) }))} />
          </div>
          <div className="actions">
            <Link className="btn primary" href={`/run?model=${encodeURIComponent(model)}`}>Use this model <span aria-hidden="true">→</span></Link>
            <button type="button" onClick={() => setSaved(null)}>Configure another key</button>
          </div>
        </>
      ) : (
        <form className="key-fields" onSubmit={save}>
          <div>
            <label htmlFor="provider-api-key">API key</label>
            <input id="provider-api-key" name="api-key" type="password" autoComplete="off" spellCheck={false}
              aria-describedby="key-detection" placeholder="Paste an API key" required minLength={8} maxLength={512} disabled={busy}
              onChange={(event) => {
                setKeyType(recognizeKey(event.target.value));
                if (options) setError("");
              }} />
            <div className="key-detection" id="key-detection" role="status">
              {provider && <p className="key-detection-provider">Detected provider <strong>{provider.name}</strong></p>}
              <p className="help">{detectionMessage}</p>
            </div>
            {provider && (
              <a className="key-portal" href={provider.key_url} target="_blank" rel="noreferrer">
                Get an API key from {provider.name} <span aria-hidden="true">↗</span>
              </a>
            )}
          </div>
          {(provider?.requires_account_id || provider?.requires_free_confirmation) && <div key={provider.id} className="key-fields">
            {provider?.requires_account_id && <div>
              <label htmlFor="provider-account-id">Cloudflare Account ID</label>
              <input id="provider-account-id" name="account-id" type="text" autoComplete="off" required
                pattern="[0-9a-fA-F]{32}" maxLength={32} disabled={busy} />
              <p className="help">Use a Workers AI token with Workers AI and Billing Read permissions.</p>
            </div>}
            {provider?.requires_free_confirmation && <label className="check">
              <input type="checkbox" name="confirm-free" required disabled={busy} />
              {provider.id === "gemini" ? "This Google AI Studio project is on the Free plan." : "This Groq organization is on the Free plan."}
            </label>}
          </div>}
          <div><button type="submit" className="primary" disabled={busy || !provider}>{busy ? "Checking provider catalog…" : "Save key and detect models"}</button></div>
        </form>
      )}
      {error && <p className="err" role="alert">{error}</p>}
    </section>
  );
}
