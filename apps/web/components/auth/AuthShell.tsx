"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Logo } from "@/components/brand/Logo";
import { HeroCanvas } from "@/components/landing/HeroCanvas";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useAuth } from "@/components/AuthProvider";

/** Where to go after signing in: the ?next= path if it is on this site, else the dashboard. */
export function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next") ?? "";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/workflows";
}

/** Split layout for the log in and sign up pages: form on the left, product panel on the right. */
export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: React.ReactNode; footer: React.ReactNode }) {
  const { status } = useAuth();
  useEffect(() => {
    if (status === "signed-in") window.location.replace(nextPath());
  }, [status]);

  return (
    <div className="auth-page">
      <div className="auth-main">
        <div className="auth-top">
          <Link href="/" className="logo-link" aria-label="FlowForge home"><Logo /></Link>
          <ThemeToggle />
        </div>
        <div className="auth-card">
          <h1 className="enter" style={{ animationDelay: "0ms" }}>{title}</h1>
          <p className="muted enter" style={{ animationDelay: "60ms" }}>{subtitle}</p>
          <div className="enter auth-form-wrap" style={{ animationDelay: "120ms" }}>{children}</div>
          <p className="auth-switch enter" style={{ animationDelay: "180ms" }}>{footer}</p>
        </div>
        <p className="muted small auth-legal">© {new Date().getFullYear()} FlowForge</p>
      </div>
      <aside className="auth-aside" aria-hidden="true">
        <div className="auth-aside-glow" />
        <div className="auth-aside-inner">
          <h2>Automations that never drop a step.</h2>
          <ul>
            {["Draw it or describe it in plain English", "Retries, approvals and replay built in", "Every run logged step by step"].map((t, i) => (
              <li key={t} className="enter" style={{ animationDelay: `${300 + i * 90}ms` }}>
                <span className="tick"><Check size={12} strokeWidth={3} /></span> {t}
              </li>
            ))}
          </ul>
          <HeroCanvas />
        </div>
      </aside>
    </div>
  );
}
