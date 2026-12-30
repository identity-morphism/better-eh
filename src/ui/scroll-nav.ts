/**
 * Fixed side arrows for an endless-scroll view (feed or gallery).
 *
 * Infinite scroll can leave the reader deep in appended pages, far from the pager. The arrows sit
 * at the right edge while the view's infinite setting is on, each hiding at its own end, and jump
 * straight to the top or bottom of the grown document. The jumps are instant, so reduced motion
 * needs no separate branch.
 */

import { getSettings, onSettingsChange } from "../settings";
import type { UserSettings } from "../types";
import { buttonEl, el, icon, whenAborted } from "./dom";

/** Distance from either end at which the arrow toward that end appears. */
const SHOW_PX = 480;

export interface ScrollNavOptions {
  /** View lifetime; aborting removes the listeners and the settings subscription. */
  signal: AbortSignal;
  /** Whether this view's infinite-scroll setting enables the arrows. */
  enabled: (settings: Readonly<UserSettings>) => boolean;
  /** Accessible name for the arrow group, e.g. "Gallery scroll". */
  label: string;
}

/** Build the arrow rail; hidden until the view scrolls away from an end in infinite mode. */
export function createScrollNav({ signal, enabled, label }: ScrollNavOptions): HTMLElement {
  const toTop = buttonEl(
    {
      class: "icon-btn scroll-nav-btn",
      "aria-label": "Back to top",
      title: "Back to top",
    },
    icon("arrowUp"),
  );
  const toBottom = buttonEl(
    {
      class: "icon-btn scroll-nav-btn",
      "aria-label": "Go to bottom",
      title: "Go to bottom",
    },
    icon("arrowDown"),
  );
  const nav = el("nav", { class: "scroll-nav", "aria-label": label }, toTop, toBottom);
  nav.hidden = true;

  const sync = (): void => {
    if (!enabled(getSettings())) {
      nav.hidden = true;
      return;
    }
    const y = window.scrollY;
    toTop.hidden = y <= SHOW_PX;
    toBottom.hidden = document.documentElement.scrollHeight - (y + window.innerHeight) <= SHOW_PX;
    nav.hidden = toTop.hidden && toBottom.hidden;
  };

  toTop.addEventListener("click", () => window.scrollTo(0, 0), { signal });
  toBottom.addEventListener(
    "click",
    () => window.scrollTo(0, document.documentElement.scrollHeight),
    { signal },
  );
  window.addEventListener("scroll", sync, { passive: true, signal });
  const off = onSettingsChange(sync);
  whenAborted(signal, off);
  sync();
  return nav;
}
