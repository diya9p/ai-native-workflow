"use client";

import { Sparkles } from "lucide-react";
import { PROVIDER_INFO, PROVIDERS } from "@anw/engine/models";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { AiStatus, GeneratedWorkflow } from "@/lib/api";
import { ApiError, api, formatCost } from "@/lib/api";

const EXAMPLES = [
  "When a Razorpay payment webhook arrives for more than ₹5,000, ask a manager to approve, then post the details to a Slack webhook.",
  "Every morning at 9 IST, fetch today's weather for Bengaluru and summarise it in one friendly sentence.",
  "When a support message comes in by webhook, classify it as refund, delivery or other with an LLM, and if it is a refund, ask for approval.",
];

/** "Describe it in English" → a draft graph on the canvas. Nothing is saved until the user presses Save. */
export function GenerateDialog({
  onClose,
  onGenerated,
  canvasHasWork,
}: {
  onClose: () => void;
  onGenerated: (wf: GeneratedWorkflow) => void;
  canvasHasWork: boolean;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quotaHit, setQuotaHit] = useState(false);
  const [ai, setAi] = useState<AiStatus | null>(null);

  useEffect(() => {
    api.aiStatus().then(setAi).catch(() => setAi(null));
  }, []);

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const wf = await api.generateWorkflow(text);
      onGenerated(wf);
    } catch (e) {
      setQuotaHit(e instanceof ApiError && (e.status === 429 || e.status === 400));
      setError((e as Error).message);
      api.aiStatus().then(setAi).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Generate workflow">
        <div className="modal-title"><span className="modal-icon"><Sparkles size={18} /></span><h2>Describe your workflow</h2></div>
        <p className="muted small">
          Say what should start it and what should happen. The AI drafts the graph, our validator checks it, and you review it
          before saving.{canvasHasWork ? " This replaces what is on the canvas (unsaved until you press Save)." : ""}
        </p>
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={EXAMPLES[0]} autoFocus />
        <div className="examples">
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" className="btn ghost small" onClick={() => setText(ex)}>
              {ex.length > 60 ? `${ex.slice(0, 60)}…` : ex}
            </button>
          ))}
        </div>
        {ai && <p className="muted small gen-quota">{whoPays(ai)} · <Link href="/settings">AI keys and usage</Link></p>}
        {error && (
          <p className="error small">
            {error} {quotaHit && <Link href="/settings">Add your key</Link>}
          </p>
        )}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || text.trim().length < 10} onClick={generate}>
            {busy ? "Generating…" : <><Sparkles size={14} /> Generate</>}
          </button>
        </div>
      </div>
    </div>
  );
}

/** One line on whose key this generation will use. */
function whoPays(ai: AiStatus): string {
  const own = PROVIDERS.find((p) => ai.ownKeys[p]);
  if (own) return `Uses your own ${PROVIDER_INFO[own].label} key`;
  if (!PROVIDERS.some((p) => ai.platform[p])) return "Add your own AI key to use AI";
  return `${ai.free.remaining} of ${ai.free.limit} free AI calls left today`;
}

export function describeGeneration(wf: GeneratedWorkflow): string {
  const cost = wf.usage?.costUsd != null ? ` · ${formatCost(wf.usage.costUsd)}` : "";
  return wf.issues.length
    ? `Draft has ${wf.issues.length} issue(s) to fix${cost}`
    : `Generated in ${wf.attempts} attempt${wf.attempts > 1 ? "s" : ""}${cost}. Review, then Save.`;
}
