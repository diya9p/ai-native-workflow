"use client";

import { NODE_SPECS } from "@anw/engine/catalog";
import { WORKFLOW_TEMPLATES } from "@anw/engine/templates";
import {
  ArrowRight,
  Bot,
  Check,
  Clock,
  FlaskConical,
  Globe,
  Hand,
  History,
  IndianRupee,
  MessageCircle,
  MousePointerClick,
  Play,
  Plug,
  RotateCcw,
  Sheet,
  ShieldCheck,
  Sparkles,
  Webhook,
  Zap,
  Gem,
  Moon,
  Route,
} from "lucide-react";
import { PROVIDERS } from "@anw/engine/models";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { Logo } from "@/components/brand/Logo";
import { HeroCanvas } from "@/components/landing/HeroCanvas";
import { stagger, trackSpotlight, useReveal } from "@/lib/motion";
import { smoothScrollTo } from "@/lib/smoothScroll";

export default function LandingPage() {
  useReveal();

  // In-page links (hero button, footer) glide to their section instead of jumping.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.("a[href^='#'], a[href^='/#']");
      const id = link?.getAttribute("href")?.split("#")[1];
      if (id && smoothScrollTo(id)) e.preventDefault();
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return (
    <div className="page landing">
      <AppHeader variant="marketing" />

      <main>
        {/* ---------- hero ---------- */}
        <section className="home hero">
          <div className="hero-glow" aria-hidden="true" />
          <div className="hero-copy">
            <span className="eyebrow enter" style={stagger(0)}>
              <Sparkles size={13} /> AI-native workflow automation
            </span>
            <h1>
              <span className="enter" style={stagger(1, 90)}>Automations that </span>
              <span className="gradient-text enter" style={stagger(2, 90)}>never drop a step.</span>
            </h1>
            <p className="lede enter" style={stagger(3, 90)}>
              Draw a workflow on the canvas or describe it in plain English. FlowForge runs it durably, with retries, human approvals
              and a step-by-step log for every run. Built for payments, WhatsApp and support teams.
            </p>
            <div className="hero-ctas enter" style={stagger(4, 90)}>
              <Link href="/signup" className="btn primary lg shine">
                Start building free <ArrowRight size={16} />
              </Link>
              <a href="#how" className="btn lg">
                <Play size={14} /> See how it works
              </a>
            </div>
            <ul className="feature-row">
              {HERO_POINTS.map(([Icon, label], i) => (
                <li key={label} className="enter" style={stagger(i, 70, 500)}><Icon size={14} /> {label}</li>
              ))}
            </ul>
          </div>
          <HeroCanvas />
        </section>

        {/* ---------- integrations marquee ---------- */}
        <section id="integrations" className="marquee-band" aria-label="Integrations">
          <p className="band-label">Connects to the tools your business already runs on</p>
          <div className="marquee">
            <div className="marquee-track">
              {/* Four copies: each half of the track is wider than any screen, so the
                  loop (shift by half) never shows an empty stretch. */}
              {[...INTEGRATIONS, ...INTEGRATIONS, ...INTEGRATIONS, ...INTEGRATIONS].map(([Icon, label, color], i) => (
                <span key={i} className="marquee-item" aria-hidden={i >= INTEGRATIONS.length}>
                  <span className="marquee-icon" style={{ background: color }}><Icon size={15} /></span>
                  {label}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- features bento ---------- */}
        <section id="features" className="home section-lg">
          <SectionHead
            kicker="Features"
            title="Everything a production workflow needs"
            text="Most automation tools are great until something fails at 2 AM. FlowForge is built around what happens when it does."
          />
          <div className="bento">
            {FEATURES.map((f, i) => (
              <article
                key={f.title}
                className={`bento-card spotlight reveal ${f.wide ? "wide" : ""}`}
                data-reveal
                style={{ transitionDelay: `${(i % 3) * 80}ms` }}
                onMouseMove={trackSpotlight}
              >
                <span className="bento-icon" style={{ "--tone": f.tone } as React.CSSProperties}><f.icon size={18} /></span>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
                {f.visual}
              </article>
            ))}
          </div>
        </section>

        {/* ---------- how it works ---------- */}
        <section id="how" className="home section-lg">
          <SectionHead kicker="How it works" title="From idea to a live automation in minutes" />
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className="step reveal" data-reveal style={{ transitionDelay: `${i * 120}ms` }}>
                <span className="step-num">{i + 1}</span>
                <span className="step-icon"><s.icon size={20} /></span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* ---------- product showcase ---------- */}
        <section className="home section-lg">
          <SectionHead
            kicker="See every step"
            title="Know exactly what happened, and why"
            text="Every run keeps the input, output, timing, attempts and AI cost of each step. Replay from any step without redoing the ones before it."
          />
          <Showcase />
        </section>

        {/* ---------- use cases ---------- */}
        <section className="home section-lg">
          <SectionHead kicker="Use cases" title="Start from a template that already works" />
          <div className="usecases">
            {WORKFLOW_TEMPLATES.map((t, i) => (
              <article key={t.id} className="usecase spotlight reveal" data-reveal style={{ transitionDelay: `${i * 100}ms` }} onMouseMove={trackSpotlight}>
                <div className="flow-chips">
                  {t.definition.nodes.slice(0, 4).map((n, j) => (
                    <span key={n.id} className="flow-chip-wrap">
                      {j > 0 && <ArrowRight size={12} className="flow-arrow" />}
                      <span className="flow-chip">{n.name}</span>
                    </span>
                  ))}
                </div>
                <h3>{t.name}</h3>
                <p>{t.description}</p>
              </article>
            ))}
          </div>
        </section>

        {/* ---------- numbers ---------- */}
        <section className="home">
          <div className="stats reveal" data-reveal>
            {[
              [String(NODE_SPECS.length), "building blocks, from webhooks to AI agents"],
              [String(WORKFLOW_TEMPLATES.length), "ready-made templates for India-first workflows"],
              [String(PROVIDERS.length), "AI providers, including free tiers from Gemini, Groq and OpenRouter"],
              ["100%", "of runs logged step by step"],
            ].map(([n, label]) => (
              <div key={label} className="stat">
                <strong>{n}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>
        </section>

        {/* ---------- FAQ ---------- */}
        <section id="faq" className="home section-lg faq-wrap">
          <SectionHead kicker="FAQ" title="Questions, answered" />
          <div className="faq">
            {FAQ.map(([q, a]) => (
              <details key={q} className="faq-item reveal" data-reveal>
                <summary>
                  {q}
                  <span className="faq-plus" aria-hidden="true" />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* ---------- final CTA ---------- */}
        <section className="home">
          <div className="cta-band reveal" data-reveal>
            <div className="cta-glow" aria-hidden="true" />
            <h2>Build your first workflow today</h2>
            <p>Create a free account, pick a template, and press Run. It takes about two minutes.</p>
            <div className="hero-ctas center-row">
              <Link href="/signup" className="btn primary lg shine">Get started free <ArrowRight size={16} /></Link>
              <Link href="/login" className="btn lg">Log in</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="home footer-grid">
          <div className="footer-brand">
            <Logo />
            <p className="muted small">Durable, AI-native workflow automation. Made in India.</p>
          </div>
          {FOOTER.map(([title, links]) => (
            <div key={title} className="footer-col">
              <h4>{title}</h4>
              {links.map(([label, href]) => (
                <Link key={label} href={href}>{label}</Link>
              ))}
            </div>
          ))}
        </div>
        <div className="home footer-bottom">
          <span className="muted small">© {new Date().getFullYear()} FlowForge</span>
        </div>
      </footer>
    </div>
  );
}

function SectionHead({ kicker, title, text }: { kicker: string; title: string; text?: string }) {
  return (
    <div className="section-intro reveal" data-reveal>
      <span className="kicker">{kicker}</span>
      <h2>{title}</h2>
      {text && <p>{text}</p>}
    </div>
  );
}

/** A framed, static mock of the editor with tabs for the canvas, run log and evals. */
function Showcase() {
  const [tab, setTab] = useState<"log" | "evals" | "approvals">("log");
  return (
    <div className="showcase reveal" data-reveal>
      <div className="window-bar">
        <span className="dots"><i /><i /><i /></span>
        <span className="window-title">Refund triage · Run 0c73</span>
        <div className="showcase-tabs" role="tablist">
          {(
            [
              ["log", "Run log"],
              ["approvals", "Approvals"],
              ["evals", "Evals"],
            ] as const
          ).map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? "on" : ""} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="showcase-body" key={tab}>
        {tab === "log" && (
          <div className="mock-log">
            {[
              ["success", "Refund request", "Manual trigger", "2 ms", ""],
              ["success", "Normalise request", "Transform", "3 ms", ""],
              ["success", "Over ₹5,000?", "Condition", "1 ms", "→ true"],
              ["success", "Classify reason", "LLM · claude-haiku", "812 ms", "$0.0004"],
              ["failed", "Notify warehouse", "HTTP request", "1.2 s", "×3 retries"],
              ["success", "Notify warehouse", "Replayed from here", "240 ms", "reused 4 steps"],
            ].map(([status, name, type, ms, extra], i) => (
              <div key={i} className={`mock-row ${status}`} style={stagger(i, 70)}>
                <span className={`dot ${status}`} />
                <span className="mock-name">{name}</span>
                <span className="mock-type">{type}</span>
                {extra && <span className={`pill ${status === "failed" ? "failed" : ""}`}>{extra}</span>}
                <span className="mock-ms">{ms}</span>
              </div>
            ))}
          </div>
        )}
        {tab === "approvals" && (
          <div className="mock-approval">
            <div className="approval">
              <div className="approval-head">
                <span className="node-icon cat-people"><Hand size={15} /></span>
                <span>
                  <strong>Refund ₹7,500 to Asha?</strong>
                  <span className="muted small">Waiting for your decision · 2 min ago</span>
                </span>
              </div>
              <pre>{`{ "reason": "Parcel arrived damaged", "order": "A-1001" }`}</pre>
              <div className="approval-actions">
                <span className="btn success"><Check size={14} /> Approve</span>
                <span className="btn danger-outline">Reject</span>
              </div>
            </div>
            <p className="muted small">Runs pause at an approval step and resume exactly where they stopped once someone decides.</p>
          </div>
        )}
        {tab === "evals" && (
          <div className="mock-evals">
            <div className="mock-eval-head">
              <strong>Classify reason</strong>
              <span className="pill success">9/10 passed</span>
            </div>
            <div className="eval-history big">
              {[60, 70, 70, 80, 90, 80, 90, 100, 90, 100].map((v, i) => (
                <div key={i} className="eval-bar"><span className={v === 100 ? "ok" : "bad"} style={{ height: `${v}%`, animationDelay: `${i * 50}ms` }} /></div>
              ))}
            </div>
            <ul className="check-list">
              <li className="ok"><span>✓</span><span><strong>Equals</strong> category = &quot;refund&quot;</span></li>
              <li className="ok"><span>✓</span><span><strong>Max cost</strong> $0.01</span></li>
              <li className="bad"><span>✕</span><span><strong>LLM judge</strong> “Polite and offers a refund” · too curt</span></li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

const HERO_POINTS: Array<[typeof Sparkles, string]> = [
  [RotateCcw, "Retries and replay"],
  [Hand, "Human approvals"],
  [FlaskConical, "Evals for AI steps"],
  [Plug, "MCP export"],
];

const INTEGRATIONS: Array<[typeof Sparkles, string, string]> = [
  [MessageCircle, "WhatsApp", "#22c55e"],
  [IndianRupee, "Razorpay", "#2563eb"],
  [Sheet, "Google Sheets", "#16a34a"],
  [Sparkles, "OpenAI", "#0f172a"],
  [Bot, "Anthropic", "#d97706"],
  [Gem, "Google Gemini", "#4285f4"],
  [Zap, "Groq", "#f55036"],
  [Moon, "Kimi", "#6366f1"],
  [Route, "OpenRouter", "#475569"],
  [Webhook, "Webhooks", "#7c3aed"],
  [Globe, "Any HTTP API", "#0891b2"],
  [Clock, "Schedules", "#db2777"],
  [Plug, "MCP clients", "#4f46e5"],
];

const FEATURES: Array<{ icon: typeof Sparkles; title: string; text: string; tone: string; wide?: boolean; visual?: React.ReactNode }> = [
  {
    icon: Sparkles,
    title: "Describe it, get a workflow",
    text: "Type what should happen in plain English. AI drafts the graph, a validator checks it, and you review before saving.",
    tone: "var(--c-ai)",
    wide: true,
    visual: (
      <div className="prompt-mock">
        <span className="typing">Payment over ₹5,000? Ask a manager, then WhatsApp a receipt</span>
        <div className="prompt-out">
          <span className="flow-chip">Webhook</span><ArrowRight size={12} className="flow-arrow" />
          <span className="flow-chip">Condition</span><ArrowRight size={12} className="flow-arrow" />
          <span className="flow-chip">Approval</span><ArrowRight size={12} className="flow-arrow" />
          <span className="flow-chip">WhatsApp</span>
        </div>
      </div>
    ),
  },
  {
    icon: RotateCcw,
    title: "Durable by default",
    text: "Retries with backoff, error branches, idempotency keys and crash recovery. A restart never loses a run.",
    tone: "var(--c-actions)",
  },
  {
    icon: Hand,
    title: "Humans in the loop",
    text: "Pause a run for approval, then resume exactly where it stopped, even days later.",
    tone: "var(--c-people)",
  },
  {
    icon: FlaskConical,
    title: "Evals for AI steps",
    text: "Save real inputs as test cases. Change a prompt or model and see the pass rate move before you ship.",
    tone: "var(--c-triggers)",
  },
  {
    icon: Plug,
    title: "Your workflows as AI tools",
    text: "Export any workflow over MCP so Claude, ChatGPT or an IDE agent can call it, with the same retries and logs.",
    tone: "var(--accent)",
  },
  {
    icon: History,
    title: "Replay from any step",
    text: "Fix a failing step and replay from there. Steps before it are reused, so nothing is charged or sent twice.",
    tone: "var(--c-integrations)",
    wide: true,
    visual: (
      <div className="replay-mock">
        {["Trigger", "Create link", "Send WhatsApp", "Log to Sheets"].map((s, i) => (
          <span key={s} className={`replay-step ${i < 2 ? "reused" : i === 2 ? "replay" : ""}`}>
            {i < 2 ? <Check size={11} /> : i === 2 ? <RotateCcw size={11} /> : <Zap size={11} />} {s}
          </span>
        ))}
      </div>
    ),
  },
  {
    icon: ShieldCheck,
    title: "Safe webhooks",
    text: "Signatures from Twilio and Razorpay are verified and duplicate events are dropped, so a payment is never processed twice.",
    tone: "var(--ok)",
  },
];

const STEPS = [
  { icon: MousePointerClick, title: "Describe or draw", text: "Start from a template, drag nodes onto the canvas, or let AI draft the flow from a sentence." },
  { icon: Play, title: "Test with a run", text: "Press Run with sample data and watch every step light up with its input, output and timing." },
  { icon: Zap, title: "Turn it on", text: "Switch it to Active. Webhooks, schedules and MCP calls start real runs that you can monitor live." },
];

const FAQ: Array<[string, string]> = [
  ["Do I need to write code?", "No. Most workflows are built from nodes on the canvas. When you need custom logic, there is a small JavaScript node and a Transform node that uses simple templates."],
  ["Which AI models can I use?", "Anthropic, OpenAI, Google Gemini, Groq, Kimi and OpenRouter, plus any other model those providers offer. Everyone gets free AI calls each day; add your own key (Gemini, Groq and OpenRouter have free tiers) for unlimited use. FlowForge shows the estimated cost of every AI step."],
  ["What happens when a step fails?", "It retries with backoff if you allow it, then either stops the run or continues on an error branch. You can replay from the failed step once it is fixed."],
  ["Is my data safe?", "Webhook signatures from Twilio and Razorpay are verified, duplicate events are ignored, and your API keys stay in server environment variables, never in workflows."],
  ["Can I self-host it?", "Yes. FlowForge runs with Docker Compose on any server with Postgres and Redis, and there is a ready blueprint for Render."],
];

const FOOTER: Array<[string, Array<[string, string]>]> = [
  ["Product", [["Integrations", "/#integrations"], ["Features", "/#features"], ["How it works", "/#how"], ["FAQ", "/#faq"]]],
  ["Account", [["Log in", "/login"], ["Sign up", "/signup"], ["Workflows", "/workflows"]]],
  ["Build", [["Templates", "/workflows#templates"], ["Node catalog", "/#features"]]],
];
