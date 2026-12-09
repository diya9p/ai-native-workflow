"use client";

import { WORKFLOW_TEMPLATES, type WorkflowTemplate } from "@anw/engine/templates";
import {
  ArrowRight,
  Bot,
  FlaskConical,
  Hand,
  IndianRupee,
  MessageCircle,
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
import { stagger, trackSpotlight, useReveal } from "@/lib/motion";
import { timeAgo } from "@/lib/time";

export default function HomePage() {
  const router = useRouter();
  const [workflows, setWorkflows] = useState<WorkflowSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [creating, setCreating] = useState<string | null>(null);

  useReveal([workflows]);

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
            <span className="eyebrow enter" style={stagger(0)}>
              <Sparkles size={13} /> AI-native automation
            </span>
            <h1>
              <span className="enter" style={stagger(1, 90)}>Automations that </span>
              <span className="gradient-text enter" style={stagger(2, 90)}>never drop a step.</span>
            </h1>
            <p className="lede enter" style={stagger(3, 90)}>
              Draw a workflow on the canvas or describe it in plain English. FlowForge runs it durably with retries, human approvals and a
              step-by-step log for every run.
            </p>

            <form className="hero-form enter" style={stagger(4, 90)} onSubmit={(e) => void create(e)}>
              <div className="input-wrap">
                <WorkflowIcon size={16} className="input-icon" />
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name your workflow, e.g. Refund triage" aria-label="New workflow name" />
              </div>
              <button type="submit" className="btn primary lg shine" disabled={creating !== null}>
                <Plus size={16} /> Create workflow
              </button>
              <button type="button" className="btn lg" disabled={creating !== null} onClick={(e) => void create(e, true)}>
                <Sparkles size={16} /> Describe with AI
              </button>
            </form>

            <ul className="feature-row">
              {FEATURES.map(([Icon, label], i) => (
                <li key={label} className="enter" style={stagger(i, 70, 500)}><Icon size={14} /> {label}</li>
              ))}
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

        <section id="workflows" className="section reveal" data-reveal>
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

        <section id="templates" className="section reveal" data-reveal>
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

/** Decorative preview of a workflow on the canvas. */
function HeroCanvas() {
  return (
    <div className="hero-canvas" aria-hidden="true">
      <div className="hero-canvas-dots" />
      <svg className="hero-edges" viewBox="0 0 150 100">
        <path d={EDGE_1} />
        <path d={EDGE_2} />
        {/* Data packets travelling along the edges */}
        <circle r="1.5" className="packet">
          <animateMotion dur="2.4s" repeatCount="indefinite" path={EDGE_1} keyPoints="0;1;1" keyTimes="0;0.5;1" calcMode="linear" />
        </circle>
        <circle r="1.5" className="packet">
          <animateMotion dur="2.4s" begin="1.2s" repeatCount="indefinite" path={EDGE_2} keyPoints="0;1;1" keyTimes="0;0.5;1" calcMode="linear" />
        </circle>
      </svg>
      <div className="mini-node m1 cat-triggers" style={{ left: "4%", top: "11%" }}>
        <span className="mini-icon"><MessageCircle size={14} /></span>
        <span><b>WhatsApp message</b><i>Webhook</i></span>
        <span className="mini-badge ok">✓ 12ms</span>
      </div>
      <div className="mini-node m2 cat-ai" style={{ left: "54%", top: "42%" }}>
        <span className="mini-icon"><Bot size={14} /></span>
        <span><b>Triage with AI</b><i>LLM · $0.0006</i></span>
        <span className="mini-badge ok">✓ 840ms</span>
      </div>
      <div className="mini-node m3 cat-people" style={{ left: "20%", top: "73%" }}>
        <span className="mini-icon"><Hand size={14} /></span>
        <span><b>Approve refund</b><i>Human approval</i></span>
        <span className="mini-badge wait">waiting</span>
      </div>
      <div className="hero-run"><span className="live-dot" />
        Run #a41f · live
      </div>
    </div>
  );
}

const EDGE_1 = "M63 20 C 73.5 20, 70.5 50, 81 50";
const EDGE_2 = "M109.5 58.5 C 109.5 76, 102 82, 87 82";

const FEATURES: Array<[typeof Sparkles, string]> = [
  [RotateCcw, "Retries and replay"],
  [Hand, "Human approvals"],
  [FlaskConical, "Evals for AI steps"],
  [Plug, "MCP export"],
];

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
