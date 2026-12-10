import { createEmitter } from "../emitter";
import { normalizeLimit } from "../guards";
import { log, recordError, warn } from "../log";
import { isCancelled, RateLimitedError, RequestPurgedError } from "../transport/errors";
import type { RetryWithNlOptions, ViewerPageOptions } from "../transport/loader";
import type { PageData } from "../types";

/** Used when a page's info bar does not carry a size. */
export const FALLBACK_PAGE_BYTES = 2_097_152;

/** The served image's file size in bytes, parsed once by the viewer parser. */
export function pageImageBytes(page: PageData): number | null {
  return page.fileInfo.bytes;
}

/** Pages to warm in each direction for the page now on screen. */
export interface PrefetchPlan {
  readonly forward: number;
  readonly backward: number;
}

/** Navigation bursts are common; only the page the reader settles on is worth warming. */
export const PREFETCH_IDLE_MS = 150;

/** The part of a preloaded image the warmer needs: its completion state and its events. */
export interface PreloadedImage {
  readonly complete: boolean;
  readonly naturalWidth: number;
  /** False once a failed preload drops the element; true while the reader shows it. */
  readonly isConnected: boolean;
  addEventListener(
    type: "load" | "error",
    listener: () => void,
    options?: { once?: boolean },
  ): void;
}

/** A timer source; tests inject a fake so the idle debounce is deterministic. */
export interface PrefetcherClock {
  setTimeout(callback: () => void, delayMs: number): number;
  clearTimeout(handle: number): void;
}

/** Everything one prefetcher needs from the page loader, image cache, queue, settings and clock. */
interface PrefetcherDeps {
  /** Fetch and parse one viewer page, sharing the loader's in-flight request with the reader. */
  viewerPage: (url: string, options: ViewerPageOptions) => Promise<PageData>;
  preloadImage: (src: string, pageNum: number | null) => PreloadedImage;
  retryWithNl: (page: PageData, options?: RetryWithNlOptions) => Promise<PageData | null>;
  /** Whether speculative work may start without taking the queue's last slot. */
  hasSpareSlot: () => boolean;
  /**
   * The configured prefetch depth per direction. The window is this deep both ways, except after a
   * step: the trailing side drops to zero, so warming follows the reader's last move.
   */
  prefetchCount: () => number;
  /** Bytes this window may spend on speculative images. The nearest page each way is exempt. */
  byteBudget: () => number;
  /** True when an image is already cached, in flight or decoded, so it spends no new bytes. */
  imageCached: (src: string) => boolean;
  /** True when the connection asks for reduced data; warming is skipped entirely. */
  saveData: () => boolean;
  /** Timer source, so the idle debounce is controlled by the caller and tests. */
  clock: PrefetcherClock;
  /**
   * True while the tab is hidden; a warm that comes due then is deferred until the tab is visible
   * again instead of spending bytes nobody can see. Defaults to `document.hidden`.
   */
  hidden?: () => boolean;
  /**
   * Subscribe to the tab becoming visible; returns the unsubscribe. Defaults to the document's
   * `visibilitychange`; tests inject their own so the transition is deterministic.
   */
  onVisible?: (callback: () => void) => () => void;
}

/** Default visibility subscription over the document, or a no-op without one. */
function subscribeVisible(callback: () => void): () => void {
  if (typeof document === "undefined") {
    return () => undefined;
  }
  const listener = (): void => {
    if (!document.hidden) {
      callback();
    }
  };
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

/** One page in the warmed window and the state of its image. */
export type PrefetchState =
  | "current"
  | "loading"
  | "ready"
  | "failed"
  /** Planned, but this window's byte budget ran out before its image was requested. */
  | "skipped";

/** One entry in the prefetch window, as the reader's status strip renders it. */
export interface PrefetchSlot {
  /** Signed distance from the page on screen; 0 is that page. */
  readonly offset: number;
  /** Parsed viewer data, once the page's HTML has been warmed. */
  readonly page: PageData | null;
  /** The image source being warmed; replaced when a token retry finds a new one. */
  readonly src: string | null;
  readonly image: PrefetchState;
}

/** One independent warmed window; the viewer owns one per mount. */
export interface Prefetcher {
  /** Replace the current window with `data`'s neighbours, nearest first, after the idle delay. */
  warm(data: PageData): void;
  /** Stop warming further pages; orphaned requests abort, joined navigations finish. */
  cancel(): void;
  /** The current window, nearest first; the page on screen is offset 0. */
  slots(): readonly PrefetchSlot[];
  /** Observe each window change; the returned function unsubscribes. */
  subscribe(listener: (slots: readonly PrefetchSlot[]) => void): () => void;
}

/**
 * Build one prefetch window owner.
 *
 * Every piece of mutable scheduling state lives in this closure, so two prefetchers can run side by
 * side without cancelling or debouncing each other.
 */
export function createPrefetcher(deps: PrefetcherDeps): Prefetcher {
  const clock = deps.clock;
  let generation = 0;
  let timer: number | undefined;
  let inflight: AbortController | null = null;
  /** One request at a time, so a warm can never occupy more than one queue slot. */
  let chain: Promise<void> = Promise.resolve();
  const slots = new Map<number, PrefetchSlot>();
  const emitter = createEmitter<readonly PrefetchSlot[]>();

  const ordered = (): PrefetchSlot[] =>
    [...slots.values()].sort(
      (left, right) => Math.abs(left.offset) - Math.abs(right.offset) || left.offset - right.offset,
    );

  function notify(): void {
    emitter.emit(ordered());
  }

  function patchSlot(offset: number, patch: Partial<PrefetchSlot>): void {
    const previous = slots.get(offset) ?? {
      offset,
      page: null,
      src: null,
      image: "loading" as const,
    };
    slots.set(offset, { ...previous, ...patch });
    notify();
  }

  function stop(): void {
    generation += 1;
    if (timer !== undefined) {
      clock.clearTimeout(timer);
      timer = undefined;
    }
    // A prefetch that nobody joined is cancelled outright; a navigation that shares the request
    // protects it (see `cancel` in the loader).
    inflight?.abort();
    inflight = null;
  }

  /** Serialise prefetch requests, so the two directions cannot fill every queue slot. */
  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = chain.then(task, task);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Fetch one warmed page, leaving at least one free queue slot for the reader.
   *
   * The capacity check is deliberately conservative: when the only free slot would be taken, the
   * walk stops instead of queueing. The next mount starts a fresh window, so nothing is lost.
   */
  async function warmPage(
    href: string,
    mine: number,
    signal: AbortSignal,
  ): Promise<PageData | null> {
    return exclusive(async () => {
      if (generation !== mine) {
        return null;
      }
      if (!deps.hasSpareSlot()) {
        return null;
      }
      try {
        return await deps.viewerPage(href, {
          priority: "prefetch",
          signal,
          cancel: true,
        });
      } catch (error) {
        if (error instanceof RateLimitedError) {
          // The site is throttling us: stop both directions now instead of finishing the depth.
          stop();
          return null;
        }
        // A purged warm is our own queue dropping speculation, not a page failure: like a
        // cancellation, it ends this walk silently.
        if (!isCancelled(error) && !(error instanceof RequestPurgedError)) {
          warn("prefetch page failed", href, error);
        }
        return null;
      }
    });
  }

  /**
   * Warm one page's image, publishing its load state and letting a failure trigger a single
   * no-limit retry.
   */
  function preloadPageImage(
    page: PageData,
    offset: number,
    mine: number,
    signal: AbortSignal,
  ): void {
    const source = page.imgSrc;
    const mark = (state: PrefetchState): void => {
      if (generation !== mine || signal.aborted) {
        return;
      }
      const slot = slots.get(offset);
      // A retry may have replaced the source while the old request's event was pending.
      if (slot?.src !== source) {
        return;
      }
      patchSlot(offset, { image: state });
    };

    if (source === null) {
      mark("failed");
      return;
    }
    const img = deps.preloadImage(source, page.pageNum);
    if (img.complete && img.naturalWidth > 0) {
      mark("ready");
      return;
    }

    img.addEventListener("load", () => mark("ready"), { once: true });
    img.addEventListener(
      "error",
      () => {
        if (deps.imageCached(source) === false && img.isConnected) {
          // The reader adopted this element; its visible slot owns the retry ladder now.
          return;
        }
        mark("failed");
        if (generation !== mine || signal.aborted) {
          return;
        }
        void deps.retryWithNl(page, { signal, priority: "prefetch" }).then((retried) => {
          if (!retried?.imgSrc || generation !== mine) {
            return;
          }
          if (signal.aborted || slots.get(offset)?.src !== source) {
            return;
          }
          patchSlot(offset, { page: retried, src: retried.imgSrc, image: "loading" });
          preloadPageImage(retried, offset, mine, signal);
        });
      },
      { once: true },
    );
  }

  async function warmOneWay(
    start: PageData,
    step: (page: PageData) => string | null,
    direction: 1 | -1,
    mine: number,
    signal: AbortSignal,
    depth: number,
    budget: { total: number; spent: number },
  ): Promise<void> {
    let page = start;
    for (let index = 0; index < depth; index++) {
      if (generation !== mine) {
        break;
      }
      const href = step(page);
      if (href === null) {
        break;
      }
      const next = await warmPage(href, mine, signal);
      if (next === null || generation !== mine) {
        break;
      }
      const offset = direction * (index + 1);
      const nextSrc = next.imgSrc;
      if (nextSrc !== null) {
        // The nearest page each way is exempt: a page turn must never wait on the budget. Deeper
        // pages are admitted only while the window's remaining bytes can hold their file size;
        // an image already decoded in the cache spends nothing.
        const cached = deps.imageCached(nextSrc);
        const cost = cached ? 0 : (pageImageBytes(next) ?? FALLBACK_PAGE_BYTES);
        // A zero-cost page is already requested; it must not be skipped just because the exempt
        // nearest page already pushed the window past its byte total.
        if (index > 0 && cost > 0 && budget.spent + cost > budget.total) {
          log("prefetch budget reached", direction === 1 ? "ahead" : "behind", next.counterText);
          for (let rest = index; rest < depth; rest++) {
            patchSlot(direction * (rest + 1), { page: null, src: null, image: "skipped" });
          }
          break;
        }
        budget.spent += cost;
        patchSlot(offset, { page: next, src: nextSrc, image: "loading" });
        preloadPageImage(next, offset, mine, signal);
      } else {
        patchSlot(offset, { page: next, src: null, image: "failed" });
      }
      page = next;
    }
  }

  // The reader's last step, in pages: 0 until a turn settles it, reset by a new gallery. A
  // remount on the same page is not a turn, so it keeps the sign from the step that landed here.
  let lastWarm: { galleryHref: string | null; pageNum: number } | null = null;
  let lastStepSign = 0;

  function planFor(): PrefetchPlan {
    const count = normalizeLimit(deps.prefetchCount());
    if (lastStepSign > 0) {
      return { forward: count, backward: 0 };
    }
    if (lastStepSign < 0) {
      return { forward: 0, backward: count };
    }
    return { forward: count, backward: count };
  }

  const hidden = deps.hidden ?? (() => typeof document !== "undefined" && document.hidden);
  /** The page a hidden-tab warm is waiting on, or null when no warm is deferred. */
  let deferred: PageData | null = null;

  function warm(data: PageData): void {
    stop();
    deferred = data;
    slots.clear();
    slots.set(0, { offset: 0, page: data, src: data.imgSrc || null, image: "current" });
    notify();
    if (lastWarm !== null && lastWarm.galleryHref === data.galleryHref) {
      const delta = data.pageNum - lastWarm.pageNum;
      if (Number.isFinite(delta) && delta !== 0) {
        lastStepSign = Math.sign(delta);
      }
    } else {
      lastStepSign = 0;
    }
    lastWarm = { galleryHref: data.galleryHref, pageNum: data.pageNum };
    if (deps.saveData()) {
      return;
    }
    const planned = planFor();
    const forward = normalizeLimit(planned.forward);
    const backward = normalizeLimit(planned.backward);
    if (forward < 1 && backward < 1) {
      return;
    }
    const measured = deps.byteBudget();
    const budget = {
      total: Number.isFinite(measured) ? Math.max(0, measured) : Number.POSITIVE_INFINITY,
      spent: 0,
    };
    const mine = generation;
    const signal = new AbortController();
    inflight = signal;

    timer = clock.setTimeout(() => {
      timer = undefined;
      if (generation !== mine) {
        return;
      }
      // A hidden tab cannot be read from, so the warm waits for visibility instead of spending
      // the byte budget on pages nobody can see yet; `deferred` still holds this page.
      if (hidden()) {
        return;
      }
      deferred = null;
      void (async () => {
        // No re-touch pass after the walks: image-cache eviction is by distance from the
        // current page, so the pages beside the reader survive on their own.
        await Promise.all([
          forward > 0
            ? warmOneWay(data, (page) => page.nextHref, 1, mine, signal.signal, forward, budget)
            : undefined,
          backward > 0
            ? warmOneWay(data, (page) => page.prevHref, -1, mine, signal.signal, backward, budget)
            : undefined,
        ]);
      })().catch((error: unknown) => {
        warn("prefetch error", error);
      });
    }, PREFETCH_IDLE_MS);
  }

  // One visibility subscription for the prefetcher's life; `warm`'s internal `stop` must not
  // tear it down, only the public `cancel` (unmount) does.
  const unsubscribeVisible = (deps.onVisible ?? subscribeVisible)(() => {
    if (deferred !== null && !hidden()) {
      warm(deferred);
    }
  });

  return {
    warm,
    cancel: () => {
      stop();
      deferred = null;
      unsubscribeVisible();
    },
    slots: ordered,
    subscribe(listener) {
      const unsubscribe = emitter.subscribe(listener);
      try {
        listener(ordered());
      } catch (error) {
        recordError(error, "emitter listener");
      }
      return unsubscribe;
    },
  };
}
