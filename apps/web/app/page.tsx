"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { WorkflowSummary } from "@/lib/api";
import { api } from "@/lib/api";

export default function HomePage() {
  const router = useRouter();
  const [workflows, setWorkflows] = useState<WorkflowSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");

  useEffect(() => {
    api.listWorkflows().then(setWorkflows).catch((e: Error) => setError(e.message));
  }, []);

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
