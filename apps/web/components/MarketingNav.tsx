"use client";

import { ArrowRight, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { smoothScrollTo } from "@/lib/smoothScroll";
import { useAuth } from "./AuthProvider";
import { ThemeToggle } from "./ThemeToggle";

const LINKS = [
  ["Integrations", "integrations"],
  ["Features", "features"],
  ["How it works", "how"],
  ["FAQ", "faq"],
] as const;

/**
 * Landing page navigation. On wide screens the links sit in the header; on
 * phones they move into a menu. Links glide to their section and the one in
 * view is highlighted.
 */
export function MarketingNav() {
  const pathname = usePathname();
  const { status } = useAuth();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);

  // Highlight the section currently on screen.
  useEffect(() => {
    if (pathname !== "/") return;
    const sections = LINKS.map(([, id]) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(e.target.id);
      },
      { rootMargin: "-45% 0px -50% 0px" },
    );
    sections.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, [pathname]);

  // The header gets a shadow once the page has scrolled.
  useEffect(() => {
    const onScroll = () => document.documentElement.classList.toggle("scrolled", window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // A page opened at /#faq glides there once it has rendered.
  useEffect(() => {
    if (pathname !== "/" || !window.location.hash) return;
    const id = window.location.hash.slice(1);
    const t = setTimeout(() => smoothScrollTo(id), 150);
    return () => clearTimeout(t);
  }, [pathname]);

  useEffect(() => {
    document.body.classList.toggle("menu-open", open);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  const go = (id: string) => (e: React.MouseEvent) => {
    setOpen(false);
    if (pathname === "/" && smoothScrollTo(id)) e.preventDefault();
  };

  const links = LINKS.map(([label, id]) => (
    <a key={id} href={`/#${id}`} onClick={go(id)} className={active === id ? "active" : ""}>
      {label}
    </a>
  ));

  const signedIn = status === "signed-in";
  return (
    <>
      <nav className="app-nav marketing-links" aria-label="Main">{links}</nav>
      <div className="spacer" />
      <div className="nav-desktop-only"><ThemeToggle /></div>
      <div className="header-cta">
        {signedIn ? (
          <Link href="/workflows" className="btn primary">Open app <ArrowRight size={14} /></Link>
        ) : (
          <>
            <Link href="/login" className="btn ghost nav-desktop-only">Log in</Link>
            <Link href="/signup" className="btn primary">Get started <ArrowRight size={14} /></Link>
          </>
        )}
        <button className="menu-button" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      <div className={`mobile-menu ${open ? "open" : ""}`} aria-hidden={!open}>
        <nav className="mobile-links" aria-label="Mobile">{links}</nav>
        <div className="mobile-menu-foot">
          <ThemeToggle />
          {!signedIn && <Link href="/login" className="btn" onClick={() => setOpen(false)}>Log in</Link>}
        </div>
      </div>
      {open && <div className="menu-scrim" onClick={() => setOpen(false)} />}
    </>
  );
}
