import { useCallback, useEffect, useRef, type RefObject } from "react";

/** After a jump, the page's own scroll isn't the visitor's until it's been still this long (ms). */
const SETTLE_MS = 160;

type Pages = readonly (readonly [number, number])[];
type Settling = RefObject<{ on: boolean; timer: number }>;

/**
 * Where the scroll is, as a position along the pages: 1 while holding on the second page, 1.5
 * halfway through the gap between the second and third, and so on. `pages` are ranges of scroll
 * in vh.
 */
export function pagePosition(pages: Pages, scrollVh: number) {
  for (let i = 0; i < pages.length; i++) {
    const [from, to] = pages[i];
    if (scrollVh < from && i > 0) return i - 1 + (scrollVh - pages[i - 1][1]) / (from - pages[i - 1][1]);
    if (scrollVh <= to) return i;
  }
  return pages.length - 1;
}

/** The page's full height (vh): its last page's range, plus the screen showing it. */
export const scrollHeight = (pages: Pages) => pages[pages.length - 1][1] + 100;

function settle(settling: Settling) {
  const s = settling.current;
  s.on = true;
  window.clearTimeout(s.timer);
  s.timer = window.setTimeout(() => (s.on = false), SETTLE_MS);
}

/** Jump the scroll to the start of page `index`, without that counting as the visitor's scroll. */
function jump(pages: Pages, settling: Settling, index: number) {
  settle(settling);
  window.scrollTo({ top: (pages[index][0] / 100) * window.innerHeight, behavior: "instant" });
}

/**
 * The 2.5D site's scroll as a timeline (sphereConfig.pages): while enabled, `onScroll` is told the
 * page position (see pagePosition) whenever the visitor scrolls. Keys (↓ / Page Down / Space,
 * ↑ / Page Up) and the returned `jumpTo` go straight to a page instead, calling `onJump` with its
 * index, so the scene can play its way there.
 */
export function useScrollTimeline(enabled: boolean, pages: Pages, current: RefObject<number>, onScroll: (position: number) => void, onJump: (index: number) => void) {
  const settling = useRef({ on: false, timer: 0 });

  useEffect(() => {
    if (!enabled) return;
    // Start at the first page, whatever the browser remembered (the scene starts there).
    jump(pages, settling, 0);
    const scrolled = () => {
      if (settling.current.on) return settle(settling);
      onScroll(pagePosition(pages, (window.scrollY / window.innerHeight) * 100));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest("input, textarea, button, a, [contenteditable]")) return;
      const step = ["ArrowDown", "PageDown", " "].includes(e.key) ? 1 : ["ArrowUp", "PageUp"].includes(e.key) ? -1 : 0;
      const next = Math.round(current.current) + step;
      if (!step || next < 0 || next >= pages.length) return;
      e.preventDefault();
      jump(pages, settling, next);
      onJump(next);
    };
    window.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", scrolled);
      window.removeEventListener("keydown", onKey);
    };
  }, [enabled, pages, current, onScroll, onJump]);

  return useCallback(
    (index: number) => {
      jump(pages, settling, index);
      onJump(index);
    },
    [pages, onJump],
  );
}
