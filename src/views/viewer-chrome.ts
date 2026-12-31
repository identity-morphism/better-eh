/**
 * Which reader chrome shows. Idle, pinning, the pointer's reach and keyboard focus are one state
 * here; the result lands on `body[data-chrome]`, the only thing the stylesheet reads to show or
 * hide a group. The idle cursor (`body.no-cursor`) is the same state's other output.
 */

import { setCursorHidden } from "../view-mode";

const HIDE_AFTER_MS = 3000;

/** The groups of chrome, each with the elements that belong to it. */
const GROUP_SELECTORS = {
  top: "#hud",
  sides: "#page-nav",
  bottom: "#hud-counter, #page-info, #thumb-rail",
} as const;

export type ChromeGroup = keyof typeof GROUP_SELECTORS;

const GROUPS = Object.keys(GROUP_SELECTORS) as ChromeGroup[];

/** Every control whose use by a finger keeps the chrome up. */
export const CHROME_SELECTOR = `${Object.values(GROUP_SELECTORS).join(", ")}, #hud-layout-menu`;

export interface ChromeState {
  /** The idle timer ran out, or a tap put the chrome away. */
  idle: boolean;
  /** Held up until unpinned. */
  pinned: boolean;
  /** The groups the last activity reached for, or null for all of them. */
  reach: readonly ChromeGroup[] | null;
  /** The group holding keyboard focus. */
  focused: ChromeGroup | null;
}

/**
 * Pinning shows everything. A focused group never hides, because a control turning
 * `visibility:hidden` drops focus to <body> and restarts the next Tab at the top.
 */
export function visibleChrome({ idle, pinned, reach, focused }: ChromeState): ChromeGroup[] {
  return GROUPS.filter(
    (group) => pinned || focused === group || (!idle && (reach === null || reach.includes(group))),
  );
}

/**
 * Which chrome a mouse at this point is reaching for: each group shows only near its own edge, so
 * the middle of the page stays clear.
 */
export function reachAt(x: number, y: number): ChromeGroup[] {
  const near: Record<ChromeGroup, boolean> = {
    top: y < 120,
    sides: x < 150 || x > window.innerWidth - 150,
    bottom: y > window.innerHeight - 190,
  };
  return GROUPS.filter((group) => near[group]);
}

function focusedGroup(): ChromeGroup | null {
  const active = document.activeElement;
  const group = GROUPS.find((name) => active?.closest(GROUP_SELECTORS[name]));
  // A mouse click focuses a button too, which must not hold the chrome up.
  return group !== undefined && active?.matches(":focus-visible") === true ? group : null;
}

export interface ViewerChrome {
  /** Show the cursor and the reached groups (all by default), and restart the idle timer. */
  wake(reach?: readonly ChromeGroup[] | null): void;
  /**
   * The middle of the page was hit. A mouse pins or unpins; a tap shows or hides, because a finger
   * has no hover to dismiss with.
   */
  toggle(touch: boolean): void;
  /** Whether the chrome is idle, which also hides the cursor. */
  idle(): boolean;
}

/** Start the chrome shown; aborting `signal` drops the timer and the attribute. */
export function createViewerChrome(reader: HTMLElement, signal: AbortSignal): ViewerChrome {
  let idle = false;
  let pinned = false;
  let reach: readonly ChromeGroup[] | null = null;
  let timer: number | undefined;

  const paint = (): void => {
    setCursorHidden(document.body, idle);
    document.body.dataset.chrome = visibleChrome({
      idle,
      pinned,
      reach,
      focused: focusedGroup(),
    }).join(" ");
  };
  const rest = (): void => {
    clearTimeout(timer);
    idle = !pinned;
    paint();
  };
  const wake = (next: readonly ChromeGroup[] | null = null): void => {
    reach = next;
    idle = false;
    clearTimeout(timer);
    timer = window.setTimeout(rest, HIDE_AFTER_MS);
    paint();
  };

  reader.addEventListener("focusin", () => wake(), { signal });
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      delete document.body.dataset.chrome;
    },
    { once: true },
  );
  wake();

  return {
    wake,
    toggle(touch: boolean): void {
      pinned = touch ? idle : !pinned;
      if (touch && !pinned) {
        rest();
        return;
      }
      wake();
    },
    idle: () => idle,
  };
}
