"use client";

import { MODELS, PROVIDER_INFO, PROVIDERS, parseModelRef, priceLabel, type Provider } from "@anw/engine/models";
import Link from "next/link";
import { useState } from "react";
import { useAiProviders } from "@/lib/aiProviders";

const CUSTOM = "__custom__";

function providerOf(ref: string): Provider | undefined {
  try {
    return parseModelRef(ref).provider;
  } catch {
    return undefined;
  }
}

/**
 * Model picker for AI steps: models grouped by provider, marked when the
 * user has no key (own or free quota) for that provider, plus any other
 * "<provider>:<model id>" typed in by hand.
 */
export function ModelPicker({ value, onChange, label = "Model" }: { value: string; onChange: (v: string) => void; label?: string }) {
  const ai = useAiProviders();
  const known = MODELS.some((m) => m.ref === value);
  const [custom, setCustom] = useState(!known && value !== "");
  const provider = providerOf(value);
  const usable = (p: Provider) => !ai || ai.providers[p];

  return (
    <div className="field">
      <span>{label}</span>
      <select
        value={custom ? CUSTOM : value}
        onChange={(e) => {
          if (e.target.value === CUSTOM) {
            setCustom(true);
            return;
          }
          setCustom(false);
          onChange(e.target.value);
        }}
        aria-label={label}
      >
        {PROVIDERS.map((p) => {
          const info = PROVIDER_INFO[p];
          const tag = !usable(p) ? " · add a key" : info.freeTier ? " · free tier" : "";
          return (
            <optgroup key={p} label={`${info.label}${tag}`}>
              {MODELS.filter((m) => m.provider === p).map((m) => (
                <option key={m.ref} value={m.ref}>
                  {m.label} ({priceLabel(m)})
                </option>
              ))}
            </optgroup>
          );
        })}
        <option value={CUSTOM}>Other model…</option>
      </select>

      {custom && (
        <input
          className="mono"
          value={value}
          spellCheck={false}
          placeholder="openrouter:meta-llama/llama-3.3-70b-instruct:free"
          onChange={(e) => onChange(e.target.value.trim())}
          aria-label="Model id"
        />
      )}
      {custom && (
        <em className="muted small">
          Write it as provider:model, with provider one of {PROVIDERS.join(", ")}. Copy the model id from the provider&apos;s docs.
        </em>
      )}
      {ai && provider && !ai.providers[provider] && (
        <em className="small model-warn">
          No {PROVIDER_INFO[provider].label} key yet, so this step will fail.{" "}
          <Link href="/settings">Add a key</Link>
          {ai.defaultModel && (
            <>
              {" "}or{" "}
              <button type="button" className="linklike" onClick={() => { setCustom(false); onChange(ai.defaultModel!); }}>
                use {MODELS.find((m) => m.ref === ai.defaultModel)?.label ?? ai.defaultModel}
              </button>
            </>
          )}
        </em>
      )}
    </div>
  );
}
