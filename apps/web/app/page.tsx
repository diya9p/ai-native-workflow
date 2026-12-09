"use client";

import { WORKFLOW_TEMPLATES, type WorkflowTemplate } from "@anw/engine/templates";
import {
  ArrowRight,
  Bot,
  FlaskConical,
  Hand,
  IndianRupee,
  MessageCircle,
  Play,
  Plug,
  Plus,
  RotateCcw,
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
import type { IntegrationStatus, WorkflowSummary } from "@/lib/api";
import { api } from "@/lib/api";
import { timeAgo } from "@/lib/time";

export default function HomePage() {
  const router = useRouter();
  const [workflows, setWorkflows] = useState<WorkflowSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [creating, setCreating] = useState<string | null>(null);

  useEffect(() => {
    api.listWorkflows().then(setWorkflows).catch((e: Error) => setError(e.message));
    api.integrations().then(setStatus).catch(() => setStatus(null));
  }, []);

  async function startFromTemplate(t: WorkflowTemplate) {
    setCreating(t.id);
    try {
      const wf = await api.createWorkflow(t.name, { description: t.description, definition: t.definition });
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
      <AppHeader />

      <main className="home">
        <section className="hero">
          <div className="hero-glow" aria-hidden="true" />
          <div className="hero-copy">
            <span className="eyebrow">
              <Sparkles size={13} /> AI-native automation
            </span>
            <h1>
              Automations that <span className="gradient-text">never drop a step.</span>
            </h1>
            <p className="lede">
              Draw a workflow on the canvas or describe it in plain English. FlowForge runs it durably with retries, human approvals and a
              step-by-step log for every run.
            </p>

            <form className="hero-form" onSubmit={(e) => void create(e)}>
              <div className="input-wrap">
                <WorkflowIcon size={16} className="input-icon" />
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name your workflow, e.g. Refund triage" aria-label="New workflow name" />
              </div>
              <button type="submit" className="btn primary lg" disabled={creating !== null}>
                <Plus size={16} /> Create workflow
              </button>
              <button type="button" className="btn lg" disabled={creating !== null} onClick={(e) => void create(e, true)}>
                <Sparkles size={16} /> Describe with AI
              </button>
            </form>

            <ul className="feature-row">
              <li><RotateCcw size={14} /> Retries and replay</li>
              <li><Hand size={14} /> Human approvals</li>
              <li><FlaskConical size={14} /> Evals for AI steps</li>
              <li><Plug size={14} /> MCP export</li>
            </ul>
          </div>

          <HeroCanvas />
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
              {[0, 1, 2].map((i) => <div key={i} className="wf-card skeleton" />)}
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
              {filtered.map((wf) => (
                <Link key={wf.id} href={`/workflows/${wf.id}`} className="wf-card">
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
            {WORKFLOW_TEMPLATES.map((t) => (
              <button key={t.id} type="button" className="template-card" disabled={creating !== null} onClick={() => void startFromTemplate(t)}>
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

/** Decorative preview of a workflow on the canvas. */
function HeroCanvas() {
  return (
    <div className="hero-canvas" aria-hidden="true">
      <div className="hero-canvas-dots" />
      <svg className="hero-edges" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d="M42 20 C 49 20, 47 50, 54 50" vectorEffect="non-scaling-stroke" />
        <path d="M73 58.5 C 73 76, 68 82, 58 82" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mini-node cat-triggers" style={{ left: "4%", top: "11%" }}>
        <span className="mini-icon"><MessageCircle size={14} /></span>
        <span><b>WhatsApp message</b><i>Webhook</i></span>
        <span className="mini-badge ok">✓ 12ms</span>
      </div>
      <div className="mini-node cat-ai" style={{ left: "54%", top: "42%" }}>
        <span className="mini-icon"><Bot size={14} /></span>
        <span><b>Triage with AI</b><i>LLM · $0.0006</i></span>
        <span className="mini-badge ok">✓ 840ms</span>
      </div>
      <div className="mini-node cat-people" style={{ left: "20%", top: "73%" }}>
        <span className="mini-icon"><Hand size={14} /></span>
        <span><b>Approve refund</b><i>Human approval</i></span>
        <span className="mini-badge wait">waiting</span>
      </div>
      <div className="hero-run">
        <Play size={11} /> Run #a41f · live
      </div>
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
