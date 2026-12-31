/**
 * Reader pointer input: idle cursor, pinned chrome, tap and swipe navigation, pinch and pan.
 *
 * Mouse input never drives gestures: a mouse press belongs to the click-to-turn handler. One-finger
 * touch either swipes to another page or, while zoomed in fit-height, pans.
 */

import type { PageIntent, ReaderDirection } from "../reader-mode";
import { getSettings } from "../settings";
import type { ReadingDirection } from "../settings-schema";
import { setCursorHidden } from "../view-mode";
import type { ZoomController } from "../zoom";

const HIDE_CURSOR_AFTER = 3000;
const SWIPE_MIN = 50;

/** Controls that are only hit while the chrome shows; using one keeps it up. */
const CHROME = "#hud, #page-nav, #page-info, #hud-counter, #thumb-rail, #hud-layout-menu";

/**
 * Which chrome a mouse at this point is reaching for: each group shows only near its own edge, so
 * the middle of the page stays clear.
 */
function zoneAt(x: number, y: number): string {
  const zones: string[] = [];
  if (y < 120) {
    zones.push("top");
  }
  if (x < 150 || x > window.innerWidth - 150) {
    zones.push("sides");
  }
  if (y > window.innerHeight - 190) {
    zones.push("bottom");
  }
  return zones.join(" ");
}

/** Everything the gesture handlers need from the mount. */
export interface ViewerGestureDeps {
  reader: HTMLElement;
  signal: AbortSignal;
  zoom: ZoomController;
  /** Whether the vertical stack owns the layout right now. */
  continuous: () => boolean;
  swipeIntent: (
    dx: number,
    minDistance: number,
    direction: ReadingDirection,
  ) => ReaderDirection | null;
  clickIntent: (ratio: number, direction: ReadingDirection) => PageIntent;
  go: (direction: ReaderDirection) => void;
}

/** Live gesture state the mount still reads: the cursor and its wake-up. */
export interface ViewerGestures {
  /** Show the cursor and chrome, or only the named `zone` of it, and restart the idle timer. */
  showCursor(zone?: string | null): void;
  /** Whether the idle timer has hidden the cursor. */
  cursorHidden(): boolean;
}

/** Wire every pointer listener on the reader element; cleanup rides the mount signal. */
export function createViewerGestures(deps: ViewerGestureDeps): ViewerGestures {
  const { reader, signal, zoom } = deps;
  let chromePinned = false;
  let cursorHidden = false;
  let cursorTimer: number | undefined;

  const hideCursor = (): void => {
    if (chromePinned) {
      return;
    }
    cursorHidden = true;
    setCursorHidden(document.body, true);
  };
  const showCursor = (zone: string | null = null): void => {
    if (zone === null) {
      delete document.body.dataset.zone;
    } else {
      document.body.dataset.zone = zone;
    }
    cursorHidden = false;
    setCursorHidden(document.body, false);
    clearTimeout(cursorTimer);
    cursorTimer = window.setTimeout(hideCursor, HIDE_CURSOR_AFTER);
  };
  // Only a real mouse wakes the chrome by moving or pressing. A finger turns pages without it, so
  // the artwork stays clear; browsers also emit compatibility mouse events after a tap, which is
  // why these listen for pointer events and check the type.
  const wakeForMouse = (event: PointerEvent): void => {
    if (event.pointerType !== "touch" && event.pointerType !== "pen") {
      showCursor(zoneAt(event.clientX, event.clientY));
    }
  };
  let touched = false;
  window.addEventListener("pointermove", wakeForMouse, { signal });
  window.addEventListener(
    "pointerdown",
    (event) => {
      touched = event.pointerType === "touch" || event.pointerType === "pen";
      if (!touched) {
        wakeForMouse(event);
        return;
      }
      // Restart the idle timer while a finger is using the controls.
      if (!cursorHidden && event.target instanceof Element && event.target.closest(CHROME)) {
        showCursor();
      }
    },
    { capture: true, signal },
  );
  reader.addEventListener("wheel", () => showCursor("bottom"), { passive: true, signal });
  showCursor();

  // Keyboard focus must never lose its control to the idle fade: a focused HUD control
  // becoming `visibility:hidden` drops focus to <body> and restarts the next Tab at the top.
  reader.addEventListener("focusin", () => showCursor(), { signal });

  const toggleChrome = (): void => {
    // A mouse pins or unpins; a tap shows or hides, because a finger has no hover to dismiss with.
    chromePinned = touched ? cursorHidden : !chromePinned;
    document.body.classList.toggle("hud-pinned", chromePinned);
    if (chromePinned) {
      clearTimeout(cursorTimer);
      cursorHidden = false;
      setCursorHidden(document.body, false);
    } else if (touched) {
      clearTimeout(cursorTimer);
      hideCursor();
    } else {
      showCursor();
    }
  };
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(cursorTimer);
      delete document.body.dataset.zone;
      document.body.classList.remove("hud-pinned");
    },
    { once: true },
  );

  let suppressClick = false;
  let swipeStart: { x: number; y: number } | null = null;
  const activePointers = new Map<number, { x: number; y: number }>();
  let pinchStart: { distance: number; zoom: number } | null = null;
  let panPoint: { x: number; y: number } | null = null;

  reader.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "mouse") {
        return;
      }
      activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (activePointers.size === 2) {
        // A second touch always ends the swipe candidate, even in modes where pinch is not ours.
        swipeStart = null;
        panPoint = null;
        suppressClick = true;
        const [first, second] = [...activePointers.values()];
        if (
          first !== undefined &&
          second !== undefined &&
          getSettings().fitHeight &&
          !deps.continuous()
        ) {
          pinchStart = {
            distance: Math.hypot(second.x - first.x, second.y - first.y),
            zoom: zoom.getZoomLevel(),
          };
        }
        return;
      }
      // A swipe that the browser did not follow with a click must not swallow the next tap.
      suppressClick = false;
      if (zoom.getZoomLevel() > 1 && getSettings().fitHeight && !deps.continuous()) {
        // While zoomed, one finger pans instead of swiping to another page.
        swipeStart = null;
        panPoint = { x: event.clientX, y: event.clientY };
      } else {
        swipeStart = { x: event.clientX, y: event.clientY };
      }
    },
    { signal },
  );
  reader.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "mouse" || !activePointers.has(event.pointerId)) {
        return;
      }
      activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinchStart === null && panPoint !== null && activePointers.size === 1) {
        const dx = event.clientX - panPoint.x;
        const dy = event.clientY - panPoint.y;
        if (dx !== 0 || dy !== 0) {
          event.preventDefault();
          zoom.panBy(dx, dy);
          panPoint = { x: event.clientX, y: event.clientY };
          suppressClick = true;
        }
        return;
      }
      if (pinchStart === null || activePointers.size < 2) {
        return;
      }
      const [first, second] = [...activePointers.values()];
      if (first === undefined || second === undefined) {
        return;
      }
      const distance = Math.hypot(second.x - first.x, second.y - first.y);
      if (pinchStart.distance <= 0 || distance <= 0) {
        return;
      }
      event.preventDefault();
      zoom.setZoom(pinchStart.zoom * (distance / pinchStart.distance), getSettings().fitHeight);
      suppressClick = true;
    },
    { passive: false, signal },
  );
  reader.addEventListener(
    "pointerup",
    (event) => {
      const pinching = pinchStart !== null;
      const panning = panPoint !== null;
      if (event.pointerType !== "mouse") {
        activePointers.delete(event.pointerId);
        if (activePointers.size < 2) {
          pinchStart = null;
        }
        panPoint = null;
      }
      if (pinching || panning) {
        swipeStart = null;
        suppressClick = true;
        return;
      }
      if (swipeStart === null || event.pointerType === "mouse") {
        swipeStart = null;
        return;
      }
      const dx = event.clientX - swipeStart.x;
      const dy = event.clientY - swipeStart.y;
      swipeStart = null;
      if (Math.abs(dx) < Math.abs(dy) * 1.5) {
        return;
      }
      const intent = deps.swipeIntent(dx, SWIPE_MIN, getSettings().readingDirection);
      if (intent === null) {
        return;
      }
      suppressClick = true;
      deps.go(intent);
    },
    { signal },
  );
  reader.addEventListener(
    "pointercancel",
    (event) => {
      activePointers.delete(event.pointerId);
      if (activePointers.size < 2) {
        pinchStart = null;
      }
      swipeStart = null;
      panPoint = null;
    },
    { signal },
  );

  reader.addEventListener(
    "click",
    (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest(
          "#hud, #page-info, #page-nav, #hud-help, #hud-layout-menu, #img-error, button, a, input, select, textarea, label",
        )
      ) {
        return;
      }
      if (zoom.consumePanned() || suppressClick) {
        suppressClick = false;
        return;
      }
      const ratio = event.clientX / Math.max(1, window.innerWidth);
      const intent = deps.clickIntent(ratio, getSettings().readingDirection);
      if (intent === "toggle") {
        toggleChrome();
      } else {
        deps.go(intent);
      }
    },
    { signal },
  );

  return {
    showCursor,
    cursorHidden: () => cursorHidden,
  };
}
