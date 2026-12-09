"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useAuth } from "./AuthProvider";

/** Landing page header buttons: log in / get started, or "Open app" when already signed in. */
export function HeaderCta() {
  const { status } = useAuth();
  if (status === "signed-in") {
    return (
      <div className="header-cta">
        <Link href="/workflows" className="btn primary">Open FlowForge <ArrowRight size={14} /></Link>
      </div>
    );
  }
  return (
    <div className="header-cta">
      <Link href="/login" className="btn ghost">Log in</Link>
      <Link href="/signup" className="btn primary">Get started <ArrowRight size={14} /></Link>
    </div>
  );
}
