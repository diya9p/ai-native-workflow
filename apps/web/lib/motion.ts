"use client";

import { useEffect } from "react";

/**
 * Adds "in-view" to every [data-reveal] element as it scrolls into view, so CSS
 * can fade it in. Elements stay revealed once shown.
 */
export function useReveal(deps: unknown[] = []) {
  useEffect(() => {
    const items = document.querySelectorAll<HTMLElement>("[data-reveal]:not(.in-view)");
    if (!("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("in-view"));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("in-view");
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    items.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** Mouse handler that moves a soft highlight under the cursor (see .spotlight in globals.css). */
export function trackSpotlight(e: React.MouseEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty("--mx", `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty("--my", `${e.clientY - rect.top}px`);
}

/** Inline style that delays an element's entrance animation by its position in a list. */
export const stagger = (index: number, step = 60, base = 0) => ({ animationDelay: `${base + index * step}ms` }) as React.CSSProperties;
