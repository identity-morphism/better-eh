import { getSettings, onSettingsChange } from "../settings";
import type { UserSettings } from "../types";
import { buttonEl, el, whenAborted } from "./dom";
import type { CursorPage, PageCursorState, PageFeedOptions } from "./page-cursor";
import { createPageCursor } from "./page-cursor";

/** How far ahead of the viewport the next page is requested, in CSS pixels. */
const DEFAULT_ROOT_MARGIN = "800px 0px";

/** Pages one scroll gesture may chain before the sentinel asks for a deliberate next step. */
const DEFAULT_MAX_CHAINED_PAGES = 4;

/** Options for the infinite-scroll sentinel: the feed contract plus its own presentation. */
interface InfiniteScrollOptions<T> extends PageFeedOptions<T> {
  /**
   * Append one page's fresh items to the view. `beforeKey` names the item the fresh items belong
   * immediately ahead of (a backfill inserting before an already-appended later page); views that
   * only ever append at the end ignore it.
   */
  append: (items: readonly T[], beforeKey?: string) => void;
  /** Plural subject for the failure line, e.g. "galleries". */
  noun: string;
  /** How far ahead of the viewport to fetch, in IntersectionObserver rootMargin syntax. */
  rootMargin?: string;
  /** Pages one scroll gesture may chain before showing Load more. */
  maxChainedPages?: number;
  /** Called after an append, a failure, or the end so the view can re-sync its own chrome. */
  onChange?: (() => void) | undefined;
  /** Register `loadNext` so a history restore can pull one page at a time past the chain cap. */
  registerAdvance?: ((next: () => Promise<boolean>) => () => void) | undefined;
  /** View lifetime; aborts observation and in-flight loads. */
  signal: AbortSignal;
}

export interface InfiniteScrollHandle {
  /** Sentinel to place after the content; hidden when the first page is also the last. */
  element: HTMLElement;
  /** Fetch the next page now; resolves to whether at least one item was appended. */
  loadNext: () => Promise<boolean>;
  /**
   * Fetch one named page now (a seek target), inserting it ahead of `beforeKey` when given;
   * resolves like {@link loadNext}. Deliberate, like `loadNext`: it resets the chain budget. Refused
   * once the view is stopped or a load failed, and, like `loadNext`, once the feed reports done: a
   * seek reaches a page the sequential walk has not, not one past the feed's end.
   */
  loadPage: (url: string, beforeKey?: string) => Promise<boolean>;
  /** Clear a failed fetch and retry the same page; resolves like {@link loadNext}. */
  retry: () => Promise<boolean>;
  /** The page cursor's current loading/done/failed/looped state. */
  state: () => PageCursorState;
  /** Stop observing and abort any in-flight page. Safe to call more than once. */
  stop: () => void;
}

/**
 * Append the next pages of a paginated view as its sentinel approaches the viewport.
 *
 * The page cursor owns sequential fetching, deduplication, loop detection and retryable failure.
 * This module is the one sentinel implementation shared by the listing views and the reader's
 * continuous mode: it owns what the user sees, the status line, the retry button and the Load more
 * escape hatch. A single gesture stops after {@link InfiniteScrollOptions.maxChainedPages}; the
 * sentinel then offers "Load more", so a jump to the end of a huge gallery cannot fetch every
 * remaining page in one burst. A failed request stops the chain until the user retries, which is
 * why the sentinel carries its own retry button instead of leaning on the view's error handling.
 */
export function infiniteScroll<T>({
  next,
  key,
  initialKeys = [],
  load,
  append,
  noun,
  rootMargin = DEFAULT_ROOT_MARGIN,
  maxChainedPages = DEFAULT_MAX_CHAINED_PAGES,
  onChange,
  registerAdvance,
  signal,
}: InfiniteScrollOptions<T>): InfiniteScrollHandle {
  const status = el("p", { class: "infinite-status", role: "status" });
  const retryButton = buttonEl({ class: "btn btn-small infinite-retry", text: "Retry" });
  retryButton.hidden = true;
  const more = buttonEl({ class: "btn btn-small infinite-more", text: "Load more" });
  more.hidden = true;
  const element = el("div", { class: "infinite-scroll" }, status, more, retryButton);
  element.hidden = next === null;

  // The cursor owns fetching and dedupe; the sentinel owns its DOM lifetime. Stopping from the view
  // (or the view signal firing) must cancel both.
  const cursor = createPageCursor<T>({ next, key, initialKeys, load, signal });
  const listeners = new AbortController();
  let armed = true;
  let chained = 0;
  let stopped = false;
  // A stop can happen while a load is in flight; read through a call so the check is not narrowed
  // to the value it had before the await.
  const isStopped = (): boolean => stopped;

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        if (armed) {
          void fetchWith(() => cursor.loadNext());
        }
        return;
      }
      // The sentinel left the pre-fetch range: the next entry is a fresh gesture, so its chain
      // budget starts over, including one that ended on Load more.
      chained = 0;
      if (!more.hidden) {
        more.hidden = true;
        status.textContent = "";
        armed = true;
        onChange?.();
      }
    },
    { rootMargin },
  );

  const finish = (text: string): void => {
    armed = false;
    more.hidden = true;
    status.textContent = text;
    observer.disconnect();
  };

  const fail = (): void => {
    armed = false;
    more.hidden = true;
    status.textContent = `Could not load more ${noun}.`;
    retryButton.hidden = false;
    observer.disconnect();
  };

  async function fetchWith(
    run: () => Promise<readonly T[] | null>,
    beforeKey?: string,
  ): Promise<boolean> {
    const before = cursor.state();
    if (!armed || stopped || before.loading || before.done || before.failed) {
      return false;
    }
    status.textContent = `Loading more ${noun}…`;

    const fresh = await run();
    const after = cursor.state();
    if (isStopped()) {
      return false;
    }
    if (after.failed) {
      fail();
      onChange?.();
      return false;
    }
    if (fresh === null) {
      if (after.done) {
        finish(after.looped ? "No more pages." : "");
        onChange?.();
      }
      return false;
    }
    const appended = fresh.length > 0;
    if (appended) {
      append(fresh, beforeKey);
    }
    if (after.done) {
      finish(after.looped ? "No more pages." : "");
      onChange?.();
      return appended;
    }

    chained += 1;
    if (chained >= maxChainedPages) {
      // The reader is at the bottom of a long document: hand the next step to a deliberate
      // gesture instead of fetching the whole remaining gallery in one scroll event. Keep
      // observing so the next gesture can re-arm automatically.
      armed = false;
      status.textContent = "";
      more.hidden = false;
      onChange?.();
      return appended;
    }

    // IntersectionObserver only reports changes: after appending, re-observe so a sentinel still
    // inside the margin (a short page) fetches the page after it. A capped run stays disarmed until
    // the user scrolls again or presses Load more.
    status.textContent = "";
    observer.unobserve(element);
    observer.observe(element);
    onChange?.();
    return appended;
  }

  const loadNext = (): Promise<boolean> => {
    if (stopped || cursor.state().failed) {
      return Promise.resolve(false);
    }
    armed = true;
    chained = 0;
    more.hidden = true;
    return fetchWith(() => cursor.loadNext());
  };

  const loadPage = (url: string, beforeKey?: string): Promise<boolean> => {
    if (stopped || cursor.state().failed) {
      return Promise.resolve(false);
    }
    armed = true;
    chained = 0;
    more.hidden = true;
    return fetchWith(() => cursor.loadPage(url), beforeKey);
  };

  const retry = (): Promise<boolean> => {
    if (stopped || cursor.state().loading) {
      return Promise.resolve(false);
    }
    cursor.retry();
    armed = true;
    chained = 0;
    retryButton.hidden = true;
    more.hidden = true;
    status.textContent = "";
    return fetchWith(() => cursor.loadNext());
  };

  let unregisterAdvance: (() => void) | null = null;

  const stop = (): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    unregisterAdvance?.();
    unregisterAdvance = null;
    cursor.stop();
    listeners.abort();
    observer.disconnect();
    signal.removeEventListener("abort", stop);
  };

  whenAborted(signal, stop);

  retryButton.addEventListener("click", () => void retry(), { signal: listeners.signal });
  more.addEventListener("click", () => void loadNext(), { signal: listeners.signal });

  if (next === null || signal.aborted) {
    observer.disconnect();
  } else {
    observer.observe(element);
  }

  // One page per call, so a history restore can pull as far down as the saved position needs.
  unregisterAdvance = registerAdvance?.(loadNext) ?? null;

  return {
    element,
    loadNext,
    loadPage,
    retry,
    state: () => cursor.state(),
    stop,
  };
}

export interface PagedRegionHandle {
  /**
   * Fetch the next page now, resolving to whether at least one item was appended. Null while the
   * region is in paged mode: there is no sentinel to fetch through, and the caller pages by
   * navigation instead. Read live on every call, so a mode switch mid-flight is honoured.
   */
  loadNext: () => Promise<boolean> | null;
  /**
   * Fetch one named page (a seek target), inserting it ahead of `beforeKey` when given for
   * backfills. Null in paged mode, like {@link loadNext}.
   */
  loadPage: (url: string, beforeKey?: string) => Promise<boolean> | null;
  /** The sentinel cursor's state, or null in paged mode (there is no cursor to report). */
  state: () => PageCursorState | null;
}

interface PagedRegionOptions<T> {
  signal: AbortSignal;
  next: string | null;
  initial: readonly T[];
  key: (item: T) => string;
  noun: string;
  /** Whether this view's setting enables infinite scroll. */
  enabled: (settings: Readonly<UserSettings>) => boolean;
  /** Container that holds the pager, and the sentinel when it belongs there. */
  slot: HTMLElement;
  /** Build the pager for the current mode; null leaves the slot empty. */
  pager: (withNext: boolean) => HTMLElement | null;
  load: (url: string, signal: AbortSignal) => Promise<CursorPage<T>>;
  /**
   * Render appended items in place; return how to undo that append. `beforeKey` is the key of the
   * item a backfilled page belongs ahead of; end-only appends ignore it.
   */
  append: (items: readonly T[], beforeKey?: string) => () => void;
  /** Put the sentinel where this view wants it (list: slot; gallery: after the grid). */
  placeSentinel: (node: HTMLElement) => void;
  /** After a mode switch or appended page, e.g. re-sync a "N of M" label. */
  onSync?: () => void;
  /** Register the sentinel's fetch so a history restore can pull pages one at a time. */
  registerAdvance?: ((next: () => Promise<boolean>) => () => void) | undefined;
}

/**
 * One pagination controller for the listing views.
 *
 * The pager and the infinite sentinel are two modes of the same region: the setting picks one, and
 * a switch tears the other down before building its replacement. Appended items are owned through
 * the undo callback each append returns, so leaving infinite mode removes exactly what it added.
 * The initial mode is drawn immediately, so the view never paints a pager the controller then
 * replaces. The returned handle fetches the next page on demand (null in paged mode), so a view
 * that must reach a later page (the gallery anchor landing) drives the same sentinel the history
 * restore registers, rather than mirroring its registration to capture it.
 */
export function createPagedRegion<T>({
  signal,
  next,
  initial,
  key,
  noun,
  enabled,
  slot,
  pager,
  load,
  append,
  placeSentinel,
  onSync,
  registerAdvance,
}: PagedRegionOptions<T>): PagedRegionHandle {
  const fillSlot = (node: HTMLElement | null): void => {
    slot.replaceChildren(...(node === null ? [] : [node]));
  };
  const undo: Array<() => void> = [];
  let scroll: InfiniteScrollHandle | null = null;
  let infinite: boolean | null = null;
  let stopped = false;

  const setMode = (on: boolean): void => {
    if (stopped || on === infinite) {
      return;
    }
    stopScroll();
    for (const revert of undo.splice(0).reverse()) {
      revert();
    }
    infinite = on;

    if (!on) {
      fillSlot(pager(true));
      onSync?.();
      return;
    }

    fillSlot(pager(false));
    scroll = infiniteScroll<T>({
      next,
      key,
      initialKeys: initial.map(key),
      noun,
      signal,
      load,
      append: (items, beforeKey) => {
        undo.push(append(items, beforeKey));
      },
      // Forward fail/end syncs too: the sentinel's onChange covers append, failure and end,
      // where the append wrapper alone only ever saw successful pages.
      onChange: onSync,
      registerAdvance,
    });
    placeSentinel(scroll.element);
    onSync?.();
  };

  const stopScroll = (): void => {
    scroll?.stop();
    scroll?.element.remove();
    scroll = null;
  };

  const off = onSettingsChange((settings) => setMode(enabled(settings)));
  const stop = (): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    off();
    signal.removeEventListener("abort", stop);
    stopScroll();
  };

  whenAborted(signal, stop);
  if (!signal.aborted) {
    setMode(enabled(getSettings()));
  }

  return {
    loadNext: () => (stopped || scroll === null ? null : scroll.loadNext()),
    loadPage: (url, beforeKey) =>
      stopped || scroll === null ? null : scroll.loadPage(url, beforeKey),
    state: () => (stopped || scroll === null ? null : scroll.state()),
  };
}
