import { useState } from "react";
import Select from "@/components/Select";
import type { Provider } from "@/lib/api";

export default function ModelPicker({ id, providers, value, onChange, recommended, disabled = false, requireSelection = false }: {
  id: string;
  providers: Provider[] | null;
  value: string;
  onChange: (model: string) => void;
  recommended?: string;
  disabled?: boolean;
  requireSelection?: boolean;
}) {
  const [selectedProvider, setSelectedProvider] = useState("");
  const available = providers?.filter((item) => item.ready && item.models.length) ?? [];
  const provider = available.find((item) => item.models.includes(value)) ?? available.find((item) => item.id === selectedProvider);
  const providerId = `${id}-provider`;

  return (
    <div className="row">
      <div>
        <label htmlFor={providerId}>Provider</label>
        <Select id={providerId} value={provider?.id} disabled={disabled}
                placeholder={!providers ? "Loading providers…" : available.length ? "Choose a provider" : "No providers available"}
                options={available.map((item) => ({ value: item.id, label: item.name }))}
                onChange={(next) => {
                  if (requireSelection) {
                    if (next !== provider?.id) onChange("");
                    setSelectedProvider(next);
                    return;
                  }
                  const models = available.find((item) => item.id === next)?.models ?? [];
                  const model = recommended && models.includes(recommended) ? recommended : models[0];
                  if (model) onChange(model);
                }} />
      </div>
      <div>
        <label htmlFor={id}>Model</label>
        <Select key={provider?.id} id={id} value={value} onChange={onChange} disabled={disabled} searchable
                placeholder={!providers ? "Loading models…" : provider ? "Choose a model" : "Choose a provider first"}
                options={(provider?.models ?? []).map((model) => ({
                  value: model, label: model.slice(model.indexOf("/") + 1),
                  hint: model === recommended ? "Recommended for structured data" : undefined,
                }))} />
      </div>
    </div>
  );
}
