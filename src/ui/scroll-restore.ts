/** How long a history restore keeps retrying while lazy content grows the document. */
const SCROLL_RESTORE_TIMEOUT_MS = 8000;

/** How long the document may stop growing before the restore gives up. */
const SCROLL_RESTORE_STALL_MS = 3000;

/** How often the restore measures and scrolls; doing it every frame forces a layout each frame. */
const SCROLL_RESTORE_SAMPLE_MS = 100;

/**
 * A saved position named by content instead of pixels: the stable `data-scroll-anchor` id of the
 * item that sat at the reading line when the position was captured, and that item's viewport-top
 * offset then. Resolving it after a remount lands on the same item even when heights above it
 * changed (viewport, thumbnail size, late images) — the pixel fallback only covers positions no
 * view anchored.
 */
export interface ScrollAnchor {
  id: string;
  top: number;
}

/** Every dependency defaults to the browser; a caller (or a test fake) supplies only overrides. */
export interface ScrollRestoreDeps {
  scrollTo?: (y: number) => void;
  scrollY?: () => number;
  scrollHeight?: () => number;
  now?: () => number;
  frame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
  timeoutMs?: number;
  /** Spacing between layout samples; the loop still yields once per frame. */
  sampleMs?: number;
  /** Ask the mounted endless-scroll region for one more page. */
  advance?: () => Promise<boolean>;
  /**
   * Resolve the saved semantic anchor to the scroll position it currently names, or null while its
   * item has not been rendered yet. When it resolves it replaces the pixel target outright.
   */
  resolveAnchor?: () => number | null;
  /** Called once when the restore finishes on its own; a caller stop does not call it. */
  onDone?: () => void;
}

/**
 * Scroll to a saved history position while appended pages grow the document.
 *
 * Paged views can restore in one sample, but an infinite-scroll view renders only its first page
 * first: the saved target clamps to the current bottom, and the next pages arrive after the mount.
 * Re-apply the target on a slow clock until it is reachable (within two pixels) or the deadline
 * passes, so the restore does not force a layout every frame. The caller stops the returned
 * function on unmount or user input, and `onDone` lets it drop those listeners when the restore
 * finishes by itself.
 */
export function restoreScrollWhenReady(
  target: number,
  {
    scrollTo = (y: number) => {
      window.scrollTo(0, y);
    },
    scrollY = () => window.scrollY,
    scrollHeight = () => document.documentElement.scrollHeight,
    now = () => performance.now(),
    frame = (callback: () => void) => window.requestAnimationFrame(callback),
    cancelFrame = (handle: number) => window.cancelAnimationFrame(handle),
    timeoutMs = SCROLL_RESTORE_TIMEOUT_MS,
    sampleMs = SCROLL_RESTORE_SAMPLE_MS,
    advance = () => Promise.resolve(false),
    resolveAnchor,
    onDone = () => undefined,
  }: ScrollRestoreDeps = {},
): () => void {
  let finished = false;
  let pending: number | null = null;
  let stopped = false;

  const stop = (): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    if (pending !== null) {
      cancelFrame(pending);
      pending = null;
    }
  };

  const finish = (): void => {
    if (finished) {
      return;
    }
    finished = true;
    stop();
    onDone();
  };

  if (target <= 0) {
    scrollTo(0);
    finish();
    return stop;
  }

  const deadline = now() + timeoutMs;
  let draining = false;
  let advanceExhausted = false;
  let lastHeight = scrollHeight();
  let lastGrowth = now();
  let lastSample = now() - sampleMs;

  // The position this sample aims at: the semantic anchor's current resolution while its item is
  // rendered, otherwise the saved pixel position. Recomputed per sample and per appended page,
  // since an append is what brings the anchored item into the document.
  const goal = (): number => {
    const resolved = resolveAnchor?.();
    return resolved === null || resolved === undefined ? target : Math.max(0, resolved);
  };

  const tick = (): void => {
    pending = null;
    if (stopped) {
      return;
    }

    const at = now();
    if (at - lastSample < sampleMs) {
      pending = frame(tick);
      return;
    }
    lastSample = at;

    const height = scrollHeight();
    const goalY = goal();
    const changed = height !== lastHeight;
    const reachedBefore = Math.abs(scrollY() - goalY) <= 2;
    // Scroll only when the document changed (the saved target may now fit) or the last attempt
    // could not reach it; an unchanged document that is already there ends below without a write.
    if (changed || !reachedBefore) {
      scrollTo(goalY);
    }
    if (changed) {
      lastHeight = height;
      lastGrowth = at;
    }
    const reached = Math.abs(scrollY() - goalY) <= 2;
    // Lazy pages can take a while; only stop early once the document has stopped growing, rather
    // than pinning the page to its clamped bottom for the full eight seconds.
    const stalled = at - lastGrowth >= SCROLL_RESTORE_STALL_MS;
    if (reached || stalled || at >= deadline) {
      finish();
      return;
    }
    // The region stops chaining after a few pages to keep one scroll gesture cheap; a restore is
    // not a gesture, so ask for the next page itself rather than waiting for a sentinel that is
    // disarmed at the cap. A refusal is final: the region has nothing more to append.
    if (!draining && !advanceExhausted) {
      draining = true;
      void drain();
      return;
    }
    pending = frame(tick);
  };

  /**
   * Append pages back to back until the saved position fits, the feed refuses, or the deadline
   * passes.
   *
   * Pages this session already fetched resolve from the loader's cache without touching the request
   * queue, so draining them here lands in one pass and the position settles in a single jump
   * instead of descending one clamped step per sample. A page that is not cached still waits its
   * turn in the queue: the drain only removes the sample clock between asks, never the fetch limits
   * themselves. Each appended page re-applies the target so the loop can stop the moment the
   * document has grown tall enough to hold it.
   */
  // Read through a call so the check is not narrowed to the value it had before the await:
  // stopping mid-drain is exactly the case the loop has to observe.
  const isStopped = (): boolean => stopped;

  const drain = async (): Promise<void> => {
    let unchanged = 0;
    while (!isStopped() && !advanceExhausted) {
      let more: boolean;
      try {
        more = await advance();
      } catch {
        advanceExhausted = true;
        break;
      }
      if (isStopped()) {
        break;
      }
      if (!more) {
        advanceExhausted = true;
        break;
      }
      const height = scrollHeight();
      if (height !== lastHeight) {
        lastHeight = height;
        lastGrowth = now();
        unchanged = 0;
      } else {
        // Appended without growing the document: stop the tight loop and let the sample clock
        // govern the next ask, rather than spinning on resolutions that make no room.
        unchanged += 1;
        if (unchanged >= 2) {
          break;
        }
      }
      const goalY = goal();
      scrollTo(goalY);
      if (Math.abs(scrollY() - goalY) <= 2 || now() >= deadline) {
        break;
      }
    }
    draining = false;
    if (!isStopped()) {
      pending = frame(tick);
    }
  };

  pending = frame(tick);
  return stop;
}
