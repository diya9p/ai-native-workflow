"use client";

import { useEffect, useRef } from "react";

type Item = [icon: React.ComponentType<{ size?: number }>, label: string, color: string];

/** Pixels per second while the strip moves on its own. */
const SPEED = 72;

/**
 * The scrolling row of integrations. It moves by itself, pauses while the
 * cursor is over it (or a finger is on it), and can be scrolled sideways
 * by trackpad, touch, shift + wheel, or by dragging with the mouse.
 *
 * It is a real scroll container holding four copies of the list. The
 * position is kept inside the second copy and shifted by one copy's width
 * when it runs past either end, so it loops without a jump in both directions.
 */
export function IntegrationStrip({ items }: { items: Item[] }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let copy = el.scrollWidth / 4;
    let pos = copy; // float position; scrollLeft is rounded by some browsers
    let paused = false;
    let resumeAt = 0;
    let last = performance.now();
    let frame = 0;

    const wrap = (x: number) => {
      if (copy <= 0) return x;
      while (x >= copy * 2) x -= copy;
      while (x < copy) x += copy;
      return x;
    };
    const place = (x: number) => {
      pos = wrap(x);
      el.scrollLeft = pos;
    };
    place(pos);

    const tick = (now: number) => {
      const dt = Math.min(now - last, 64) / 1000;
      last = now;
      if (!reduced && !paused && now >= resumeAt) place(pos + SPEED * dt);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    // Manual scrolling (trackpad, touch, shift + wheel): follow it, and wait a moment before moving again.
    const onScroll = () => {
      if (Math.abs(el.scrollLeft - pos) < 2) return; // our own write
      resumeAt = performance.now() + 1200;
      place(el.scrollLeft);
    };

    // Drag to scroll with a mouse.
    let dragX: number | null = null;
    let dragStart = 0;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      dragX = e.clientX;
      dragStart = pos;
      el.classList.add("dragging");
    };
    const onMove = (e: PointerEvent) => {
      if (dragX === null) return;
      place(dragStart - (e.clientX - dragX));
    };
    const onUp = () => {
      if (dragX === null) return;
      dragX = null;
      el.classList.remove("dragging");
      resumeAt = performance.now() + 600;
    };

    const pause = () => (paused = true);
    const resume = () => {
      paused = false;
      resumeAt = Math.max(resumeAt, performance.now() + 300);
    };
    const onResize = () => {
      const offset = pos - copy;
      copy = el.scrollWidth / 4;
      place(copy + offset);
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointerenter", pause);
    el.addEventListener("pointerleave", resume);
    el.addEventListener("touchstart", pause, { passive: true });
    el.addEventListener("touchend", resume);
    el.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("pointerenter", pause);
      el.removeEventListener("pointerleave", resume);
      el.removeEventListener("touchstart", pause);
      el.removeEventListener("touchend", resume);
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <div className="marquee" ref={ref} aria-label="Integrations, scroll sideways to see more">
      <div className="marquee-track">
        {[...items, ...items, ...items, ...items].map(([Icon, label, color], i) => (
          <span key={i} className="marquee-item" aria-hidden={i >= items.length}>
            <span className="marquee-icon" style={{ background: color }}><Icon size={15} /></span>
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}
