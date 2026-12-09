import { Bot, Hand, MessageCircle } from "lucide-react";

const EDGE_1 = "M63 20 C 73.5 20, 70.5 50, 81 50";
const EDGE_2 = "M109.5 58.5 C 109.5 76, 102 82, 87 82";

/** Decorative preview of a workflow on the canvas. */
export function HeroCanvas() {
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
