"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { WORKFLOW_TEMPLATES, type WorkflowTemplate } from "@anw/engine/templates";
import type { IntegrationStatus, WorkflowSummary } from "@/lib/api";
import { api } from "@/lib/api";

export default function HomePage() {
  const router = useRouter();
  const [workflows, setWorkflows] = useState<WorkflowSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [status, setStatus] = useState<IntegrationStatus | null>(null);

  useEffect(() => {
    api.listWorkflows().then(setWorkflows).catch((e: Error) => setError(e.message));
    api.integrations().then(setStatus).catch(() => setStatus(null));
  }, []);

  async function startFromTemplate(t: WorkflowTemplate) {
    try {
      const wf = await api.createWorkflow(t.name, { description: t.description, definition: t.definition });
      router.push(`/workflows/${wf.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const wf = await api.createWorkflow(name.trim() || "Untitled workflow");
    router.push(`/workflows/${wf.id}`);
  }

  return (
    <main className="home">
      <header className="home-header">
        <h1>AI-Native Workflow</h1>
        <p>Build automations on a canvas. Every run is logged step by step.</p>
      </header>

      <form className="new-workflow" onSubmit={create}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New workflow name" aria-label="New workflow name" />
        <button type="submit" className="btn primary">Create workflow</button>
      </form>

      <section className="templates">
        <h2>Start from a template</h2>
        <div className="template-grid">
          {WORKFLOW_TEMPLATES.map((t) => (
            <button key={t.id} type="button" className="template-card" onClick={() => void startFromTemplate(t)}>
              <strong>{t.name}</strong>
              <span className="muted small">{t.description}</span>
              <span className="template-needs">
                {t.needs.map((n) => (
                  <span key={n} className={`pill ${needReady(n, status) ? "on" : "off"}`} title={needReady(n, status) ? "Set up on the server" : "Not set up on the server yet"}>
                    {NEED_LABELS[n]}
                  </span>
                ))}
              </span>
            </button>
          ))}
        </div>
      </section>

      {error && <p className="error">Could not reach the API: {error}. Is the server running?</p>}
      {workflows === null && !error && <p className="muted">Loading…</p>}
      {workflows?.length === 0 && <p className="muted">No workflows yet. Create one above.</p>}

      <ul className="workflow-list">
        {workflows?.map((wf) => (
          <li key={wf.id}>
            <Link href={`/workflows/${wf.id}`}>
              <span className="wf-name">{wf.name}</span>
              <span className={`pill ${wf.active ? "on" : "off"}`}>{wf.active ? "Active" : "Inactive"}</span>
              <span className="muted small">v{wf.version} · updated {new Date(wf.updatedAt).toLocaleString()}</span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}

const NEED_LABELS: Record<WorkflowTemplate["needs"][number], string> = {
  whatsapp: "WhatsApp",
  razorpay: "Razorpay",
  sheets: "Google Sheets",
  llm: "LLM key",
};

/** LLM keys are reported by /api/ai/providers, not here, so the home page doesn't mark them either way. */
function needReady(need: WorkflowTemplate["needs"][number], status: IntegrationStatus | null): boolean {
  if (!status || need === "llm") return true;
  return status[need];
}
