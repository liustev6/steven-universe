import type { Centre } from "./text-points";

/**
 * The stage: the fixed box the scene and its overlays are drawn in, the page's full width and one
 * steady screen tall (100lvh: the screen with a phone browser's bars tucked away). Its height
 * doesn't change as the address bar slides in and out while scrolling (which would resize the
 * scene and re-measure the text); the bar just covers its bottom edge for a moment. Everything
 * that needs "the screen" (the scroll's pages, where text and drags are) measures this instead.
 */
export const STAGE = "fixed left-0 top-0 h-lvh w-full";

/** The stage's centre (CSS px from the window's top left), where the scene's view is centred. */
export function stageCentre(stage: HTMLElement): Centre {
  const r = stage.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** The stage's height (CSS px): one screen of scroll. */
export const stageHeight = (stage: HTMLElement | null) => stage?.clientHeight ?? window.innerHeight;
