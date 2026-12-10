"use client";

import { ChevronDown, KeyRound, LogOut, Workflow } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "./AuthProvider";

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

/** Avatar with a small menu: who is signed in, and sign out. */
export function UserMenu({ compact = false }: { compact?: boolean }) {
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (!user) return <span className="avatar skeleton" aria-hidden="true" />;
  return (
    <div className="user-menu" ref={ref}>
      <button className="user-trigger" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}>
        <span className="avatar">{initials(user.name)}</span>
        {!compact && <span className="user-name">{user.name.split(" ")[0]}</span>}
        {!compact && <ChevronDown size={14} className={`chev ${open ? "up" : ""}`} />}
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-who">
            <span className="avatar lg">{initials(user.name)}</span>
            <span>
              <strong>{user.name}</strong>
              <span className="muted small">{user.email}</span>
            </span>
          </div>
          <Link href="/workflows" className="menu-item" role="menuitem" onClick={() => setOpen(false)}>
            <Workflow size={15} /> My workflows
          </Link>
          <Link href="/settings" className="menu-item" role="menuitem" onClick={() => setOpen(false)}>
            <KeyRound size={15} /> AI keys and usage
          </Link>
          <button className="menu-item" role="menuitem" onClick={() => void signOut()}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
