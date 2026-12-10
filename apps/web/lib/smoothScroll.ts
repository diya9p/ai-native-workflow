/** Height of the sticky header plus a little breathing room. */
const HEADER_OFFSET = 72;

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * Scrolls to an element with an eased glide instead of jumping. The duration
 * grows a little with distance so long jumps don't feel rushed.
 */
export function smoothScrollTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return false;
  const start = window.scrollY;
  const target = Math.max(0, el.getBoundingClientRect().top + window.scrollY - HEADER_OFFSET);
  const distance = target - start;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || Math.abs(distance) < 2) {
    window.scrollTo(0, target);
    return true;
  }
  const duration = Math.min(1100, 450 + Math.abs(distance) * 0.18);
  const t0 = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - t0) / duration);
    window.scrollTo(0, start + distance * easeInOutCubic(t));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  history.replaceState(null, "", `#${id}`);
  return true;
}
