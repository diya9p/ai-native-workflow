"use client";

import { Check, KeyRound, Lock, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { useRequireAuth } from "@/components/AuthProvider";
import type { AiProvider, AiStatus } from "@/lib/api";
import { PROVIDER_INFO } from "@anw/engine/models";
import { refreshAiProviders } from "@/lib/aiProviders";
import { ApiError, api } from "@/lib/api";

const PLACEHOLDERS: Record<AiProvider, string> = {
  gemini: "AIza…",
  groq: "gsk_…",
  openrouter: "sk-or-…",
  kimi: "sk-…",
  anthropic: "sk-ant-…",
  openai: "sk-…",
};

const HINTS: Record<AiProvider, string> = {
  gemini: "Gemini Flash models",
  groq: "Fast open models: GPT-OSS, Llama",
  openrouter: "Hundreds of models, many free",
  kimi: "Kimi K3",
  anthropic: "Claude models",
  openai: "GPT models",
};

// Free tiers first: those are the keys most people can get without a card.
const ORDER: AiProvider[] = ["gemini", "groq", "openrouter", "kimi", "anthropic", "openai"];

const PROVIDERS = ORDER.map((id) => ({
  id,
  name: PROVIDER_INFO[id].label,
  hint: HINTS[id],
  keysUrl: PROVIDER_INFO[id].keysUrl,
  placeholder: PLACEHOLDERS[id],
  free: PROVIDER_INFO[id].freeTier,
}));

function errorText(e: unknown): string {
  if (e instanceof ApiError && e.issues.length) return e.issues[0]!.replace(/^key: /, "");
  return (e as Error).message;
}

/** Settings: today's free AI calls, and the user's own provider keys. */
export default function SettingsPage() {
  const auth = useRequireAuth();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (auth.status !== "signed-in") return;
    api.aiStatus().then(setStatus).catch((e: Error) => setError(e.message));
  }, [auth.status]);

  const free = status?.free;
  const platformOn = status && Object.values(status.platform).some(Boolean);
  const pct = free && free.limit > 0 ? Math.min(100, (free.used / free.limit) * 100) : 0;
  const resets = free ? new Date(free.resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";

  return (
    <div className="page">
      <AppHeader variant="app" />
      <main className="home dash settings">
        <section className="dash-head">
          <div>
            <h1>AI keys and usage</h1>
            <p className="muted">Choose whose key pays for workflow generation and AI steps.</p>
          </div>
        </section>

        {error && <div className="banner error-banner" role="alert">{error}</div>}

        <section className="section">
          <div className="settings-card">
            <div className="settings-card-head">
              <span className="settings-icon"><Sparkles size={17} /></span>
              <div>
                <h2>Free AI calls</h2>
                <p className="muted small">
                  {platformOn
                    ? "Everyone gets a few AI calls a day on FlowForge's keys. Generating a workflow uses one or two; each AI step in a run uses one."
                    : "Free AI calls aren't available on this server. Add your own key below to use AI features."}
                </p>
              </div>
            </div>
            {free && platformOn && (
              <div className="quota">
                <div className="quota-numbers">
                  <strong>{free.remaining}</strong>
                  <span className="muted"> of {free.limit} left today</span>
                  <span className="muted small quota-reset">Resets at {resets}</span>
                </div>
                <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={free.limit} aria-valuenow={free.used}>
                  <span style={{ width: `${pct}%` }} className={free.remaining === 0 ? "empty" : ""} />
                </div>
                <p className="muted small">Calls to a provider you've added your own key for don't count here.</p>
              </div>
            )}
            {!status && !error && <div className="skeleton quota-skeleton" />}
          </div>
        </section>

        <section className="section">
          <div className="section-head">
            <div>
              <h2>Your own API keys</h2>
              <p className="muted">
                With your own key, calls to that provider are billed to your account with them and have no daily limit.
                Gemini, Groq and OpenRouter have free tiers, so you can get a working key at no cost.
              </p>
            </div>
          </div>
          <div className="key-grid">
            {PROVIDERS.map((p) => (
              <ProviderKey key={p.id} provider={p} status={status} onChange={setStatus} />
            ))}
          </div>
          <p className="muted small key-note">
            <Lock size={13} /> Keys are encrypted before they're stored, and only the last four characters are ever shown again.
          </p>
        </section>
      </main>
    </div>
  );
}

function ProviderKey({
  provider,
  status,
  onChange,
}: {
  provider: (typeof PROVIDERS)[number];
  status: AiStatus | null;
  onChange: (s: AiStatus) => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const own = status?.ownKeys[provider.id];

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onChange(await api.saveAiKey(provider.id, value.trim()));
      refreshAiProviders();
      setValue("");
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      onChange(await api.removeAiKey(provider.id));
      refreshAiProviders();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const using = own ? "Your key" : status?.platform[provider.id] ? "Free calls" : "Not set up";
  return (
    <div className={`settings-card key-card ${provider.id}`}>
      <div className="settings-card-head">
        <span className={`settings-icon provider-${provider.id}`}><KeyRound size={17} /></span>
        <div className="key-title">
          <h3>
            {provider.name} {provider.free && <span className="pill free-pill">Free tier</span>}
          </h3>
          <span className="muted small">{provider.hint}</span>
        </div>
        <span className={`pill ${own ? "on" : status?.platform[provider.id] ? "" : "warn"}`}>{using}</span>
      </div>

      {own ? (
        <div className="key-saved">
          <code>••••••••{own.last4}</code>
          <button className="btn small" disabled={busy} onClick={() => void remove()}>
            <Trash2 size={13} /> Remove
          </button>
        </div>
      ) : null}

      <form className="key-form" onSubmit={(e) => void save(e)}>
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={own ? "Paste a new key to replace it" : provider.placeholder}
          aria-label={`${provider.name} API key`}
          disabled={busy || status?.canSaveKeys === false}
        />
        <button type="submit" className="btn primary" disabled={busy || value.trim().length < 20}>
          {saved ? <><Check size={14} /> Saved</> : own ? "Replace" : "Save key"}
        </button>
      </form>
      {status?.canSaveKeys === false && <p className="muted small">This server isn't set up to store personal keys yet.</p>}
      {error && <p className="error small">{error}</p>}
      <a className="small key-link" href={provider.keysUrl} target="_blank" rel="noreferrer">
        Get an API key from {provider.name} →
      </a>
    </div>
  );
}
