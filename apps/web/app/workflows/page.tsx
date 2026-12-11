"use client";

import { WORKFLOW_TEMPLATES, type WorkflowTemplate } from "@anw/engine/templates";
import {
  ArrowRight,
  IndianRupee,
  MessageCircle,
  Plus,
  Search,
  Sheet,
  ShieldCheck,
  Sparkles,
  Workflow as WorkflowIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { useRequireAuth } from "@/components/AuthProvider";
import type { IntegrationStatus, WorkflowSummary } from "@/lib/api";
import { loadAiProviders, withUsableModels } from "@/lib/aiProviders";
import { api } from "@/lib/api";
import { stagger, trackSpotlight } from "@/lib/motion";
import { timeAgo } from "@/lib/time";

export default function WorkflowsPage() {
  const router = useRouter();
  const [workflows, setWorkflows] = useState<WorkflowSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [creating, setCreating] = useState<string | null>(null);

  const auth = useRequireAuth();

  useEffect(() => {
    if (auth.status !== "signed-in") return;
    api.listWorkflows().then(setWorkflows).catch((e: Error) => setError(e.message));
    api.integrations().then(setStatus).catch(() => setStatus(null));
  }, [auth.status]);

  async function startFromTemplate(t: WorkflowTemplate) {
    setCreating(t.id);
    try {
      const definition = withUsableModels(t.definition, await loadAiProviders());
      const wf = await api.createWorkflow(t.name, { description: t.description, definition });
      router.push(`/workflows/${wf.id}`);
    } catch (e) {
      setError((e as Error).message);
      setCreating(null);
    }
  }

  async function create(e: React.FormEvent, withAi = false) {
    e.preventDefault();
    setCreating(withAi ? "ai" : "blank");
    try {
      const wf = await api.createWorkflow(name.trim() || "Untitled workflow");
      router.push(`/workflows/${wf.id}${withAi ? "?generate=1" : ""}`);
    } catch (err) {
      setError((err as Error).message);
      setCreating(null);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? workflows?.filter((w) => w.name.toLowerCase().includes(q) || w.description?.toLowerCase().includes(q)) : workflows;
  }, [workflows, query]);

  return (
    <div className="page">
      <AppHeader variant="app" />

      <main className="home dash">
        <section className="dash-head">
          <div>
            <h1>{auth.user ? `Welcome back, ${auth.user.name.split(" ")[0]}` : "Workflows"}</h1>
            <p className="muted">Build, run and monitor your automations.</p>
          </div>
          <form className="dash-create" onSubmit={(e) => void create(e)}>
            <div className="input-wrap">
              <WorkflowIcon size={16} className="input-icon" />
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New workflow name" aria-label="New workflow name" />
            </div>
            <button type="submit" className="btn primary" disabled={creating !== null}>
              <Plus size={15} /> Create
            </button>
            <button type="button" className="btn" disabled={creating !== null} onClick={(e) => void create(e, true)}>
              <Sparkles size={15} /> Describe with AI
            </button>
          </form>
        </section>

        {error && (
          <div className="banner error-banner" role="alert">
            <ShieldCheck size={16} />
            <span>
              Could not reach the FlowForge API: {error}. Check that the server is running and API_URL points to it.
            </span>
          </div>
        )}

        <section id="workflows" className="section">
          <div className="section-head">
            <div>
              <h2>Your workflows</h2>
              <p className="muted">{workflows ? `${workflows.length} workflow${workflows.length === 1 ? "" : "s"}` : "Loading…"}</p>
            </div>
            {workflows && workflows.length > 0 && (
              <div className="input-wrap search">
                <Search size={15} className="input-icon" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search workflows" aria-label="Search workflows" />
              </div>
            )}
          </div>

          {workflows === null && !error && (
            <div className="wf-grid">
              {[0, 1, 2].map((i) => <div key={i} className="wf-card skeleton" style={stagger(i, 120)} />)}
            </div>
          )}

          {workflows?.length === 0 && (
            <div className="empty">
              <div className="empty-icon"><WorkflowIcon size={22} /></div>
              <h3>No workflows yet</h3>
              <p className="muted">Name one above, describe it with AI, or start from a template below.</p>
              <a href="#templates" className="btn">Browse templates <ArrowRight size={14} /></a>
            </div>
          )}

          {filtered && filtered.length === 0 && workflows && workflows.length > 0 && (
            <p className="muted pad">No workflows match “{query}”.</p>
          )}

          {filtered && filtered.length > 0 && (
            <div className="wf-grid">
              {filtered.map((wf, i) => (
                <Link key={wf.id} href={`/workflows/${wf.id}`} className="wf-card spotlight" style={stagger(i, 70)} onMouseMove={trackSpotlight}>
                  <div className="wf-card-top">
                    <span className="wf-icon"><WorkflowIcon size={16} /></span>
                    <span className={`status-chip ${wf.active ? "on" : "off"}`}>
                      <span className="chip-dot" /> {wf.active ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <span className="wf-name">{wf.name}</span>
                  {wf.description && <span className="wf-desc">{wf.description}</span>}
                  <span className="wf-meta">
                    v{wf.version} · updated {timeAgo(wf.updatedAt)}
                    <ArrowRight size={14} className="wf-arrow" />
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section id="templates" className="section">
          <div className="section-head">
            <div>
              <h2>Start from a template</h2>
              <p className="muted">Ready-made flows for payments, WhatsApp and support. Open one, then tweak it on the canvas.</p>
            </div>
          </div>
          <div className="template-grid">
            {WORKFLOW_TEMPLATES.map((t, i) => (
              <button key={t.id} type="button" className="template-card spotlight" style={stagger(i, 80)} onMouseMove={trackSpotlight} disabled={creating !== null} onClick={() => void startFromTemplate(t)}>
                <span className="template-icons">
                  {t.needs.map((n) => {
                    const Icon = NEED_ICONS[n];
                    return <span key={n} className={`app-icon need-${n}`}><Icon size={15} /></span>;
                  })}
                </span>
                <strong>{t.name}</strong>
                <span className="template-desc">{t.description}</span>
                <span className="template-foot">
                  <span className="template-needs">
                    {t.needs.map((n) => (
                      <span key={n} className={`pill ${needReady(n, status) ? "" : "warn"}`} title={needReady(n, status) ? "Set up on the server" : "Not set up on the server yet"}>
                        {NEED_LABELS[n]}
                      </span>
                    ))}
                  </span>
                  <span className="use-link">
                    {creating === t.id ? "Opening…" : "Use"} <ArrowRight size={13} />
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <span className="muted small">© {new Date().getFullYear()} FlowForge · Durable workflow automation</span>
      </footer>
    </div>
  );
}

const NEED_LABELS: Record<WorkflowTemplate["needs"][number], string> = {
  whatsapp: "WhatsApp",
  razorpay: "Razorpay",
  sheets: "Google Sheets",
  llm: "LLM key",
};

const NEED_ICONS: Record<WorkflowTemplate["needs"][number], typeof Sparkles> = {
  whatsapp: MessageCircle,
  razorpay: IndianRupee,
  sheets: Sheet,
  llm: Sparkles,
};

/** LLM keys are reported by /api/ai/providers, not here, so the home page doesn't mark them either way. */
function needReady(need: WorkflowTemplate["needs"][number], status: IntegrationStatus | null): boolean {
  if (!status || need === "llm") return true;
  return status[need];
}
