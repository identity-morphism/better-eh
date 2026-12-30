import { warn } from "../log";
import { whenAborted } from "./dom";

/** One fetched page and the cursor that follows it. */
export interface CursorPage<T> {
  items: readonly T[];
  /** URL of the page after this one, or null at the end. */
  next: string | null;
}

/**
 * Load and parse one appended page, sharing the route's own document loader and parser.
 *
 * The route table builds this from page one's document loader and parse function, so a change to
 * either is made once. Tests inject a fake where the view accepts one.
 */
export type PageSource<T> = (url: string, signal: AbortSignal) => Promise<CursorPage<T>>;

/** Inputs shared by the sequential cursor and every sentinel that drives it. */
export interface PageFeedOptions<T> {
  /** URL of the page after the rendered one, or null when there is nothing more. */
  next: string | null;
  /** Stable identity of an item, so overlapping pages cannot render one twice. */
  key: (item: T) => string;
  /** Keys already rendered before the feed started. */
  initialKeys?: readonly string[];
  /** Fetch one page; the signal aborts with the view. */
  load: (url: string, signal: AbortSignal) => Promise<CursorPage<T>>;
  /** View lifetime; aborting stops the in-flight request and every later load. */
  signal: AbortSignal;
}

/** Inputs for one cursor: the feed contract only. */
type PageCursorOptions<T> = PageFeedOptions<T>;

/**
 * Page loader shared by the listing sentinel and the viewer's continuous mode.
 *
 * The cursor owns the parts a view should not reimplement: one request at a time, a seen-key set
 * that hides overlap between pages, visited-URL loop detection, and a failure state the view can
 * retry without rebuilding the cursor. Pages are normally walked sequentially, but every fetched
 * page's `next` link is remembered, so a caller that knows a later page's address (a gallery anchor
 * landing on a known thumbnail block) can fetch that page directly: the sequential next pointer is
 * always recomputed as the first unfetched link in the chain, wherever the detour fetched.
 */
export interface PageCursorState {
  /** Whether a request is in flight. */
  readonly loading: boolean;
  /** Whether the cursor reached the end, either a null next URL or a detected loop. */
  readonly done: boolean;
  /** Whether the last load threw; clear it with retry(). */
  readonly failed: boolean;
  /** Whether the cursor closed because a page pointed at itself or an already-fetched URL. */
  readonly looped: boolean;
}

interface PageCursor<T> {
  /**
   * Fetch the next sequential page and resolve with its fresh items, or null when nothing was
   * fetched (done, failed, stopped, or a concurrent call already owns the request). Concurrent
   * calls join the in-flight request.
   */
  loadNext(): Promise<readonly T[] | null>;
  /**
   * Fetch one named page out of order and resolve with its fresh items (deduplicated like
   * {@link loadNext}); an already-fetched page resolves to no items. A request in flight for a
   * different page finishes first, so fetches never overlap. A finished chain does not refuse it: a
   * seek names a page the sequential walk has not reached, so only `stop` and a failure do.
   */
  loadPage(url: string): Promise<readonly T[] | null>;
  /**
   * The cursor's current state.
   *
   * A method, not properties: a load mutates the state asynchronously, so callers must read it
   * after every await rather than let TypeScript narrow a property across one.
   */
  state(): PageCursorState;
  /** Clear failed so the same page can be requested again. Does nothing once stopped. */
  retry(): void;
  /** Abort the in-flight request and refuse further loads. Safe to call more than once. */
  stop(): void;
}

/** Create the cursor for one view lifetime; pair every cursor with stop(). */
export function createPageCursor<T>({
  next,
  key,
  initialKeys = [],
  load,
  signal,
}: PageCursorOptions<T>): PageCursor<T> {
  const controller = new AbortController();
  const abort = (): void => {
    controller.abort();
  };
  whenAborted(signal, abort);

  const isAborted = (): boolean => controller.signal.aborted;
  const seen = new Set(initialKeys);
  const fetched = new Set<string>();
  // Every fetched page's own next link, so the sequential pointer can be recomputed as the first
  // unfetched link from the head even after an out-of-order fetch recorded a later link.
  const links = new Map<string, string | null>();
  let loading = false;
  let done = next === null;
  let failed = false;
  let looped = false;
  let flight: Promise<readonly T[] | null> | null = null;
  let flightUrl: string | null = null;

  const nextUrl = (): string | null => {
    let url: string | null = next;
    const visited = new Set<string>();
    while (url !== null) {
      if (visited.has(url)) {
        looped = true;
        return null;
      }
      visited.add(url);
      if (!fetched.has(url)) {
        return url;
      }
      url = links.get(url) ?? null;
    }
    return null;
  };

  const refreshDone = (): void => {
    done = nextUrl() === null;
  };

  const fetchPage = (url: string): Promise<readonly T[] | null> => {
    loading = true;
    let request: Promise<CursorPage<T>>;
    try {
      request = load(url, controller.signal);
    } catch (error) {
      loading = false;
      if (!isAborted()) {
        // The generic sentinel line is the user surface; the cause goes to diagnostics.
        warn("appended page load failed", url, error);
        failed = true;
      }
      return Promise.resolve(null);
    }

    // The callbacks run after this assignment, so a synchronously settling loader cannot clear the
    // shared flight before it is stored.
    const chain = request
      .then((page): readonly T[] | null => {
        if (controller.signal.aborted) {
          return null;
        }
        const fresh: T[] = [];
        for (const item of page.items) {
          const id = key(item);
          if (!seen.has(id)) {
            seen.add(id);
            fresh.push(item);
          }
        }
        fetched.add(url);
        links.set(url, page.next);
        refreshDone();
        return fresh;
      })
      .catch((error: unknown) => {
        if (!isAborted()) {
          warn("appended page load failed", url, error);
          failed = true;
        }
        return null;
      })
      .finally(() => {
        loading = false;
        flight = null;
        flightUrl = null;
      });
    flight = chain;
    flightUrl = url;
    return chain;
  };

  const loadNext = (): Promise<readonly T[] | null> => {
    if (controller.signal.aborted || done || failed) {
      return Promise.resolve(null);
    }
    if (flight !== null) {
      return flight;
    }
    const url = nextUrl();
    if (url === null) {
      done = true;
      return Promise.resolve(null);
    }
    return fetchPage(url);
  };

  const loadPage = (url: string): Promise<readonly T[] | null> => {
    if (controller.signal.aborted || failed) {
      return Promise.resolve(null);
    }
    if (fetched.has(url)) {
      return Promise.resolve([]);
    }
    if (flight !== null) {
      if (flightUrl === url) {
        return flight;
      }
      // One request at a time, whoever asked first: let the flight land, then take this page.
      return flight.then(
        () => loadPage(url),
        () => loadPage(url),
      );
    }
    return fetchPage(url);
  };

  const retry = (): void => {
    if (!controller.signal.aborted) {
      failed = false;
    }
  };

  const stop = (): void => {
    controller.abort();
    signal.removeEventListener("abort", abort);
  };

  return {
    loadNext,
    loadPage,
    state() {
      return { loading, done, failed, looped };
    },
    retry,
    stop,
  };
}
