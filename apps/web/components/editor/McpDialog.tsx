"use client";

import { Plug } from "lucide-react";
import { useState } from "react";
import type { McpConfig, Workflow } from "@/lib/api";
import { api } from "@/lib/api";

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64) || "workflow";

const DEFAULT_SCHEMA = {
  type: "object",
  properties: { message: { type: "string", description: "What the workflow should work on" } },
  required: ["message"],
};

/**
 * Export the workflow as an MCP tool. AI clients connected to /mcp see it by
 * this name, description and argument schema; a call starts a run with the
 * arguments as the trigger payload and returns the run's output.
 */
export function McpDialog({ workflow, onClose, onSaved }: { workflow: Workflow; onClose: () => void; onSaved: (mcp: McpConfig) => void }) {
  const [enabled, setEnabled] = useState(workflow.mcp?.enabled ?? true);
  const [toolName, setToolName] = useState(workflow.mcp?.toolName ?? slug(workflow.name));
  const [description, setDescription] = useState(workflow.mcp?.description ?? "");
  const [schema, setSchema] = useState(JSON.stringify(workflow.mcp?.inputSchema ?? DEFAULT_SCHEMA, null, 2));
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function save() {
    let inputSchema: Record<string, unknown>;
    try {
      inputSchema = JSON.parse(schema) as Record<string, unknown>;
    } catch {
      return setStatus({ kind: "error", text: "The input schema must be valid JSON" });
    }
    try {
      const res = await api.saveMcp(workflow.id, { enabled, toolName, description, inputSchema });
      onSaved(res.mcp);
      setStatus(
        res.exported
          ? { kind: "ok", text: `Live: AI clients see the tool "${res.mcp.toolName}"` }
          : { kind: "ok", text: enabled ? "Saved. Turn the workflow Active to expose the tool." : "Saved. The tool is not exported." },
      );
    } catch (e) {
      setStatus({ kind: "error", text: e instanceof Error ? e.message : String(e) });
    }
  }

  const clientConfig = JSON.stringify({ mcpServers: { workflows: { type: "http", url: api.mcpUrl(), headers: { Authorization: "Bearer <MCP_TOKEN>" } } } }, null, 2);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="MCP export">
        <div className="modal-title"><span className="modal-icon"><Plug size={18} /></span><h2>Use this workflow as an MCP tool</h2></div>
        <p className="muted small">
          AI apps that speak MCP (Claude, ChatGPT, IDE agents) can call this workflow as a tool. Each call is a normal run, with retries,
          approvals and a run log. Works with a Manual or Webhook trigger while the workflow is Active.
        </p>
        <label className="toggle">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span className="toggle-track"><span className="toggle-thumb" /></span>
          <span>Export as a tool</span>
        </label>
        <label className="field">
          <span>Tool name</span>
          <input className="mono" value={toolName} onChange={(e) => setToolName(e.target.value)} />
        </label>
        <label className="field">
          <span>Description <em className="muted small">· the AI reads this to decide when to call the tool</em></span>
          <textarea rows={3} value={description} placeholder="Classifies a support ticket and opens a refund when the parcel arrived damaged." onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="field">
          <span>Arguments (JSON Schema) <em className="muted small">· they become the trigger payload, e.g. {"{{ input.message }}"}</em></span>
          <textarea className="mono" rows={8} spellCheck={false} value={schema} onChange={(e) => setSchema(e.target.value)} />
        </label>
        {status && <p className={`small ${status.kind === "error" ? "error" : "ok-text"}`}>{status.text}</p>}
        <details>
          <summary className="small">Connect a client</summary>
          <p className="muted small">Endpoint (Streamable HTTP): <code>{api.mcpUrl()}</code>. Example client config:</p>
          <pre>{clientConfig}</pre>
        </details>
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn primary" onClick={() => void save()}>Save</button>
        </div>
      </div>
    </div>
  );
}
