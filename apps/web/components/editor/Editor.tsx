"use client";

import type { Json } from "@anw/engine";
import { getNodeSpec } from "@anw/engine/catalog";
import type { Connection, Edge, NodeTypes } from "@xyflow/react";
import { addEdge, Background, Controls, MiniMap, ReactFlow, ReactFlowProvider, useEdgesState, useNodesState, useReactFlow } from "@xyflow/react";
import { ArrowLeft, FlaskConical, History, Loader, MousePointerClick, Play, Plug, Save, Settings2, Sparkles, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LogoMark } from "@/components/brand/Logo";
import { useRequireAuth } from "@/components/AuthProvider";
import { usableModel, useAiProviders } from "@/lib/aiProviders";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UserMenu } from "@/components/UserMenu";
import { useColorMode } from "@/lib/useColorMode";
import type { GeneratedWorkflow, RunDetail, RunSummary, Workflow } from "@/lib/api";
import { ApiError, api, FINISHED_STATUSES } from "@/lib/api";
import type { StepNode as StepNodeType } from "@/lib/flow";
import { newId, toDefinition, toFlow } from "@/lib/flow";
import { EvalPanel } from "./EvalPanel";
import { describeGeneration, GenerateDialog } from "./GenerateDialog";
import { McpDialog } from "./McpDialog";
import { NodeSettings } from "./NodeSettings";
import { DRAG_MIME, Palette } from "./Palette";
import { RunPanel } from "./RunPanel";
import { RunStatusContext } from "./RunStatusContext";
import { StepNode } from "./StepNode";

const nodeTypes: NodeTypes = { step: StepNode };

export function Editor({ workflowId }: { workflowId: string }) {
  return (
    <ReactFlowProvider>
      <EditorInner workflowId={workflowId} />
    </ReactFlowProvider>
  );
}

function EditorInner({ workflowId }: { workflowId: string }) {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [name, setName] = useState("");
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNodeType>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [savedJson, setSavedJson] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<"settings" | "evals" | "runs">("settings");
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selectedRun, setSelectedRun] = useState<RunDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [showGenerate, setShowGenerate] = useState(false);
  const [showMcp, setShowMcp] = useState(false);
  const colorMode = useColorMode();

  // "Describe with AI" on the home page opens the generate dialog straight away.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("generate") === "1") {
      setShowGenerate(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  // Success messages fade after a few seconds; errors stay until the next message.
  useEffect(() => {
    if (message?.kind !== "ok") return;
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
  }, [message]);

  const auth = useRequireAuth();

  // ---- load ---------------------------------------------------------------
  useEffect(() => {
    if (auth.status !== "signed-in") return;
    api
      .getWorkflow(workflowId)
      .then((wf) => {
        const flow = toFlow(wf.definition);
        setWorkflow(wf);
        setName(wf.name);
        setNodes(flow.nodes);
        setEdges(flow.edges);
        setIssues(wf.issues);
        // Compare against the definition as the canvas rebuilds it, so key order matches.
        setSavedJson(JSON.stringify({ name: wf.name, def: toDefinition(flow.nodes, flow.edges) }));
        setTimeout(() => fitView({ padding: "12%", maxZoom: 1, minZoom: 0.2 }), 200);
      })
      .catch((e: Error) => setMessage({ kind: "error", text: e.message }));
    api.listRuns(workflowId).then(setRuns).catch(() => undefined);
  }, [workflowId, setNodes, setEdges, fitView, auth.status]);

  const definition = useMemo(() => toDefinition(nodes, edges), [nodes, edges]);
  const dirty = workflow !== null && JSON.stringify({ name, def: definition }) !== savedJson;
  const selectedNode = nodes.find((n) => n.id === selectedId) ?? null;
  const hasTrigger = nodes.some((n) => getNodeSpec(n.data.nodeType)?.kind === "trigger");

  // ---- canvas editing -----------------------------------------------------
  const onConnect = useCallback(
    (c: Connection) =>
      setEdges((eds) => {
        const handle = c.sourceHandle ?? "main";
        const exists = eds.some((e) => e.source === c.source && e.target === c.target && (e.sourceHandle ?? "main") === handle);
        if (exists || c.source === c.target) return eds;
        return addEdge({ ...c, id: newId("e"), sourceHandle: handle, label: handle !== "main" ? handle : undefined }, eds);
      }),
    [setEdges],
  );

  const ai = useAiProviders();
  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const type = event.dataTransfer.getData(DRAG_MIME);
      const spec = getNodeSpec(type);
      if (!spec) return;
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      setNodes((ns) => {
        if (spec.kind === "trigger" && ns.some((n) => getNodeSpec(n.data.nodeType)?.kind === "trigger")) return ns;
        const taken = new Set(ns.map((n) => n.data.name));
        let name = spec.label;
        for (let i = 2; taken.has(name); i++) name = `${spec.label} ${i}`;
        const id = newId("n");
        setSelectedId(id);
        setTab("settings");
        const params = structuredClone(spec.defaults) as Record<string, Json>;
        // New AI steps start on a model this user can actually run (own key or free calls).
        if (typeof params.model === "string" && ai?.defaultModel && !usableModel(params.model, ai)) params.model = ai.defaultModel;
        return [...ns, { id, type: "step", position, data: { nodeType: type, name, params } }];
      });
    },
    [screenToFlowPosition, setNodes, ai],
  );

  const updateSelected = (patch: Partial<StepNodeType["data"]>) => {
    setNodes((ns) => ns.map((n) => (n.id === selectedId ? { ...n, data: { ...n.data, ...patch } } : n)));
    // Turning "continue on error" off removes the error output, so drop edges that used it.
    if (patch.settings && patch.settings.onError !== "branch") {
      setEdges((es) => es.filter((e) => !(e.source === selectedId && e.sourceHandle === "error")));
    }
  };

  const deleteSelected = () => {
    setNodes((ns) => ns.filter((n) => n.id !== selectedId));
    setEdges((es) => es.filter((e) => e.source !== selectedId && e.target !== selectedId));
    setSelectedId(null);
  };

  // ---- save / activate / run ----------------------------------------------
  async function save(): Promise<Workflow | null> {
    setBusy(true);
    try {
      const wf = await api.saveWorkflow(workflowId, { name, definition });
      setWorkflow(wf);
      setIssues(wf.issues);
      // Postgres jsonb reorders object keys, so remember what we sent, not what came back.
      setSavedJson(JSON.stringify({ name: wf.name, def: definition }));
      setMessage(wf.issues.length ? { kind: "error", text: "Saved as a draft. Fix the issues below before running." } : { kind: "ok", text: `Saved v${wf.version}` });
      return wf;
    } catch (e) {
      showError(e);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive() {
    if (!workflow) return;
    if (dirty && !(await save())) return;
    try {
      const wf = await api.setActive(workflowId, !workflow.active);
      setWorkflow(wf);
      setMessage({ kind: "ok", text: wf.active ? "Active: webhooks and schedules are live" : "Inactive" });
    } catch (e) {
      showError(e);
    }
  }

  async function run() {
    if (dirty) {
      const wf = await save();
      if (!wf || wf.issues.length) return;
    }
    try {
      const { runId } = await api.runWorkflow(workflowId);
      setTab("runs");
      await selectRun(runId);
    } catch (e) {
      showError(e);
    }
  }

  const showError = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.issues.length) setIssues(e.issues);
    setMessage({ kind: "error", text: e instanceof Error ? e.message : String(e) });
  }, []);

  /** Evals run against the saved workflow, so save unsaved edits first. */
  async function ensureSaved(): Promise<boolean> {
    if (!dirty) return true;
    return (await save()) !== null;
  }

  async function saveAsEval(runId: string, nodeId: string) {
    try {
      await api.evalFromStep(workflowId, runId, nodeId);
      setSelectedId(nodeId);
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === nodeId })));
      setTab("evals");
      setMessage({ kind: "ok", text: "Saved as an eval case. Adjust its checks if needed." });
    } catch (e) {
      showError(e);
    }
  }

  // ---- run log --------------------------------------------------------------
  const selectRun = useCallback(
    async (runId: string) => {
      const detail = await api.getRun(runId);
      setSelectedRun(detail);
      setRuns(await api.listRuns(workflowId));
    },
    [workflowId],
  );

  async function decide(nodeId: string, decision: "approve" | "reject", comment: string) {
    if (!selectedRun) return;
    try {
      await api.decide(selectedRun.id, nodeId, decision, comment || undefined);
      await selectRun(selectedRun.id); // status goes back to queued, so polling resumes
    } catch (e) {
      showError(e);
    }
  }

  async function cancelRun() {
    if (!selectedRun) return;
    try {
      const res = await api.cancelRun(selectedRun.id);
      setMessage({ kind: "ok", text: res.status === "cancelled" ? "Run cancelled" : "Cancelling: the worker stops at the current step" });
      await selectRun(selectedRun.id);
    } catch (e) {
      showError(e);
    }
  }

  async function replay(fromNodeId?: string) {
    if (!selectedRun) return;
    try {
      const { runId } = await api.replayRun(selectedRun.id, fromNodeId);
      await selectRun(runId);
    } catch (e) {
      showError(e);
    }
  }

  function applyGenerated(wf: GeneratedWorkflow) {
    const flow = toFlow(wf.definition);
    setNodes(flow.nodes);
    setEdges(flow.edges);
    if (name.trim() === "" || name.startsWith("Untitled")) setName(wf.name);
    setIssues(wf.issues);
    setSelectedId(null);
    setShowGenerate(false);
    setMessage({ kind: wf.issues.length ? "error" : "ok", text: describeGeneration(wf) });
    setTimeout(() => fitView({ padding: "12%", maxZoom: 1, minZoom: 0.2 }), 200);
  }

  // Live updates for the selected run over server-sent events. Each event
  // only says "something changed", so we re-read the run (debounced). A slow
  // poll stays on as a safety net in case the stream drops events.
  const liveRunId = selectedRun && !FINISHED_STATUSES.includes(selectedRun.status) ? selectedRun.id : null;
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!liveRunId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void selectRun(liveRunId), 120);
    };
    const events = new EventSource(api.runEventsUrl(liveRunId));
    events.onopen = () => setLive(true);
    events.onmessage = refresh;
    events.onerror = () => setLive(false); // EventSource reconnects by itself
    const poll = setInterval(refresh, 5000);
    return () => {
      events.close();
      clearInterval(poll);
      clearTimeout(timer);
      setLive(false);
    };
  }, [liveRunId, selectRun]);

  const stepStatus = useMemo(() => new Map((selectedRun?.steps ?? []).map((s) => [s.nodeId, s])), [selectedRun]);

  // While a run is shown, edges light up along the path it took, and flow into steps that are still in progress.
  const displayEdges = useMemo(() => {
    if (stepStatus.size === 0) return edges;
    return edges.map((e) => {
      const from = stepStatus.get(e.source);
      const to = stepStatus.get(e.target);
      const taken = from && to && from.status === "success" && (from.handle ?? "main") === (e.sourceHandle ?? "main") && to.status !== "skipped";
      if (!taken) return e;
      const active = to.status === "running" || to.status === "waiting";
      return { ...e, animated: active, className: `${e.className ?? ""} edge-taken ${active ? "edge-active" : ""}`.trim() };
    });
  }, [edges, stepStatus]);

  // Cmd/Ctrl+S saves.
  const saveRef = useLatest(save);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saveRef]);

  if (!workflow) {
    return (
      <main className="center">
        {message ? (
          <div className="empty">
            <div className="empty-icon bad"><TriangleAlert size={22} /></div>
            <h3>Could not open this workflow</h3>
            <p className="muted">{message.text}</p>
            <Link href="/workflows" className="btn"><ArrowLeft size={14} /> Back to workflows</Link>
          </div>
        ) : (
          <div className="loading"><Loader size={18} className="spin" /> Loading workflow…</div>
        )}
      </main>
    );
  }

  return (
    <div className="editor">
      <header className="toolbar">
        <Link href="/workflows" className="toolbar-home" aria-label="All workflows" title="All workflows">
          <LogoMark size={24} />
        </Link>
        <nav className="crumbs">
          <Link href="/workflows">Workflows</Link>
          <span className="crumb-sep">/</span>
          <input className="title-input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Workflow name" />
        </nav>
        <span className={`version-chip ${dirty ? "dirty" : ""}`} title={dirty ? "Unsaved changes (Ctrl+S to save)" : "Saved"}>
          v{workflow.version}
          {dirty ? <><span className="chip-dot" /> Unsaved</> : null}
        </span>
        <div className="spacer" />
        {message && (
          <span key={message.text} className={`toast ${message.kind}`} title={message.text}>
            {message.text}
          </span>
        )}
        <label className="toggle" title="Active workflows receive webhooks and run on schedule">
          <input type="checkbox" checked={workflow.active} onChange={toggleActive} />
          <span className="toggle-track"><span className="toggle-thumb" /></span>
          <span>{workflow.active ? "Active" : "Inactive"}</span>
        </label>
        <span className="toolbar-sep" />
        <button className={`btn ${workflow.mcp?.enabled ? "accent-outline" : ""}`} onClick={() => setShowMcp(true)} title="Let AI apps call this workflow as a tool">
          <Plug size={15} /> {workflow.mcp?.enabled ? "MCP tool" : "MCP"}
        </button>
        <button className="btn" onClick={() => setShowGenerate(true)}><Sparkles size={15} /> Generate</button>
        <button className="btn" onClick={save} disabled={busy || !dirty} title="Save (Ctrl+S)"><Save size={15} /> Save</button>
        <button className="btn primary" onClick={run} disabled={busy}><Play size={14} fill="currentColor" /> Run</button>
        <span className="toolbar-sep" />
        <ThemeToggle />
        <UserMenu compact />
      </header>

      <div className="workspace">
        <Palette hasTrigger={hasTrigger} />

        <div className={`canvas ${colorMode === "dark" ? "dark" : ""}`} onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }} onDrop={onDrop}>
          <RunStatusContext.Provider value={stepStatus}>
            <ReactFlow
              nodes={nodes}
              edges={displayEdges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={(_, n) => { setSelectedId(n.id); setTab("settings"); }}
              onPaneClick={() => setSelectedId(null)}
              onNodesDelete={(deleted) => deleted.some((n) => n.id === selectedId) && setSelectedId(null)}
              minZoom={0.2}
              defaultEdgeOptions={{ animated: false }}
              proOptions={{ hideAttribution: false }}
            >
              <Background gap={22} size={1.4} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable nodeBorderRadius={8} />
            </ReactFlow>
          </RunStatusContext.Provider>
          {nodes.length === 0 && (
            <div className="canvas-empty">
              <div className="empty-icon"><MousePointerClick size={22} /></div>
              <h3>Start with a trigger</h3>
              <p className="muted">Drag a trigger from the left onto the canvas, or let AI draft the whole flow.</p>
              <button className="btn primary" onClick={() => setShowGenerate(true)}><Sparkles size={15} /> Generate with AI</button>
            </div>
          )}
          {issues.length > 0 && (
            <div className="issues">
              <strong><TriangleAlert size={14} /> Fix before running</strong>
              <ul>{issues.map((i) => <li key={i}>{i}</li>)}</ul>
            </div>
          )}
        </div>

        <aside className="side-panel">
          <nav className="tabs">
            <button className={tab === "settings" ? "active" : ""} onClick={() => setTab("settings")}><Settings2 size={14} /> Settings</button>
            <button className={tab === "evals" ? "active" : ""} onClick={() => setTab("evals")}><FlaskConical size={14} /> Evals</button>
            <button className={tab === "runs" ? "active" : ""} onClick={() => setTab("runs")}>
              <History size={14} /> Runs {runs.length > 0 && <span className="count">{runs.length}</span>}
            </button>
          </nav>
          {tab === "settings" &&
            (selectedNode ? (
              <NodeSettings key={selectedNode.id} node={selectedNode} workflowId={workflowId} onChange={updateSelected} onDelete={deleteSelected} />
            ) : (
              <div className="panel-empty">
                <div className="empty-icon"><Settings2 size={20} /></div>
                <h3>No node selected</h3>
                <p className="muted small">Click a node on the canvas to edit it, or drag a new one in from the left.</p>
              </div>
            ))}
          {tab === "evals" && <EvalPanel workflowId={workflowId} node={selectedNode} ensureSaved={ensureSaved} onError={showError} />}
          {tab === "runs" && (
            <RunPanel
              runs={runs}
              selectedRun={selectedRun}
              onSelectRun={(id) => void selectRun(id)}
              onFocusNode={(id) => setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === id })))}
              onDecide={decide}
              onCancel={cancelRun}
              onReplay={replay}
              onSaveAsEval={saveAsEval}
              live={live}
            />
          )}
        </aside>
      </div>
      {showMcp && (
        <McpDialog workflow={workflow} onClose={() => setShowMcp(false)} onSaved={(mcp) => setWorkflow({ ...workflow, mcp })} />
      )}
      {showGenerate && (
        <GenerateDialog onClose={() => setShowGenerate(false)} onGenerated={applyGenerated} canvasHasWork={nodes.length > 1} />
      )}
    </div>
  );
}

/** A ref that always holds the latest value, for event listeners registered once. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
