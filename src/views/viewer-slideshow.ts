/**
 * The reader's slideshow: advance one page per interval, pause on the last page, and stop when the
 * configured interval goes away.
 *
 * Extracted from the viewer mount so the timer state machine has one owner; the viewer supplies the
 * button, the current-page probe and the step itself.
 */

import { getSettings, onSettingsChange } from "../settings";
import { icon, whenAborted } from "../ui/dom";
import { showToast } from "../ui/toast";

export interface SlideshowDeps {
  button: HTMLElement;
  signal: AbortSignal;
  /** The mounted page's next link, or null on the last page. */
  nextHref: () => string | null;
  /** Advance one page (the viewer's restart-aware step). */
  goNext: () => void;
}

export interface Slideshow {
  readonly active: boolean;
  /** Re-arm the timer from now; a no-op while stopped. */
  restart(): void;
  /**
   * Advance past a page whose image gave up, instead of sitting on its error panel until the next
   * tick. True only when it actually advanced; at the last page it stops and returns false, so the
   * viewer still shows that page's error.
   */
  skipFailed(): boolean;
  /** Stop and repaint; optionally toast why. */
  stop(message?: string): void;
}

export function createSlideshow(deps: SlideshowDeps): Slideshow {
  const { button, signal, nextHref, goNext } = deps;
  let active = false;
  let timer: number | null = null;

  const paint = (): void => {
    const label = active ? "Pause slideshow" : "Start slideshow";
    button.replaceChildren(icon(active ? "pause" : "play", true));
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(active));
    button.title = label;
  };

  const stop = (message?: string): void => {
    active = false;
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    paint();
    if (message !== undefined) {
      showToast(message);
    }
  };

  const schedule = (): void => {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    if (!active) {
      return;
    }
    const seconds = getSettings().slideshowSeconds;
    if (seconds <= 0) {
      stop("Slideshow stopped");
      return;
    }
    timer = window.setInterval(() => {
      if (document.hidden) {
        return;
      }
      if (nextHref() === null) {
        stop("Last page");
        return;
      }
      goNext();
    }, seconds * 1000);
  };

  const restart = (): void => {
    if (active) {
      schedule();
    }
  };

  const skipFailed = (): boolean => {
    if (!active) {
      return false;
    }
    if (nextHref() === null) {
      stop("Last page");
      return false;
    }
    // `goNext` is the viewer's restart-aware step, so the interval re-arms from this page.
    goNext();
    return true;
  };

  const handle = {
    get active() {
      return active;
    },
    restart,
    skipFailed,
    stop,
  } satisfies Slideshow;

  button.addEventListener(
    "click",
    () => {
      if (active) {
        stop();
        return;
      }
      if (getSettings().slideshowSeconds <= 0) {
        showToast("Set a slideshow interval in Settings");
        return;
      }
      if (nextHref() === null) {
        showToast("Last page");
        return;
      }
      active = true;
      paint();
      schedule();
    },
    { signal },
  );

  const stopOnSettings = onSettingsChange(() => {
    if (!active) {
      return;
    }
    if (getSettings().slideshowSeconds <= 0) {
      stop("Slideshow stopped");
    } else {
      restart();
    }
  });

  whenAborted(signal, () => {
    stopOnSettings();
    stop();
  });

  return handle;
}
