import { log, warn } from "../log";
import { isLoginPage } from "../parse/classify";
import { parseViewer } from "../parse/viewer";
import type { PageData } from "../types";
import { HttpError, isCancelled, LoginRequiredError, UnexpectedResponseError } from "./errors";
import { classifyResponse, isHtmlResponse, noteThrottleKind } from "./http";
import { createLru } from "./lru";
import type { MaterializedResponse, PriorityClass } from "./queue";
import { attachAbort, net, waitFor } from "./queue";

const DOC_CACHE_LIMIT = 32;
const PAGE_CACHE_LIMIT = 64;

export interface HtmlResponse {
  doc: Document;
  url: string;
}

export interface DocumentOptions {
  fresh?: boolean | undefined;
  priority?: PriorityClass | undefined;
  signal?: AbortSignal | undefined;
  /**
   * Cache the parsed document for later `document()` calls; defaults to true. Viewer and no-limit
   * loads pass false: only their parsed `PageData` is reused, so they cannot evict route
   * documents.
   */
  cache?: boolean | undefined;
}

export interface ViewerPageOptions {
  /** Bypass the cached page and refetch; a load already in flight is still joined. */
  fresh?: boolean;
  /** Abandon the wait only: a page already being fetched still lands in the cache. */
  signal?: AbortSignal;
  priority?: PriorityClass;
  /**
   * Let `signal` abort the transport too, unless an ordinary caller has joined the load. Only
   * prefetch sets this: a navigation that shares the request always wins over the warm.
   */
  cancel?: boolean;
}

export interface RetryWithNlOptions {
  /** View or prefetch-window lifetime; an aborted retry makes no request and returns null. */
  signal?: AbortSignal;
  /** Request class for the retry; defaults to critical, the reader's own repair. */
  priority?: PriorityClass;
}

interface TransportOptions {
  priority?: PriorityClass | undefined;
  signal?: AbortSignal | undefined;
}

type Transport = (url: string, options: TransportOptions) => Promise<MaterializedResponse>;

interface PageLoaderDeps {
  request: Transport;
  parseHtml: (text: string) => Document;
  parseViewer: (doc: Document, url: string) => PageData;
  /** Stop queued work below critical when the site throttles us. */
  purgeQueue: () => void;
  /** Pause speculation until a foreground request succeeds. */
  noteThrottled: () => void;
}

/** The one interface for loading a page's HTML or parsed viewer data. */
export interface PageLoader {
  /** Fetch and parse an HTML page, reusing cached documents unless `fresh`. */
  document(url: string, options?: DocumentOptions): Promise<HtmlResponse>;
  /**
   * Fetch and parse one viewer page, keyed by both requested and final URL.
   *
   * Concurrent callers share one request, so a prefetch and the navigation that lands on it open
   * the page once.
   */
  viewerPage(url: string, options?: ViewerPageOptions): Promise<PageData>;
  /** Cache already-parsed viewer data, as the shell does after the initial render. */
  seedViewerPage(url: string, data: PageData): void;
  /** Drop every cached copy of one address from both caches, aliases included. */
  invalidate(url: string): void;
  /** Re-fetch a viewer page with its no-limit token; null when it has none or fails. */
  retryWithNl(page: PageData, options?: RetryWithNlOptions): Promise<PageData | null>;
}

/** Parse one HTML text with the browser parser; the one `DOMParser` call the data modules share. */
export function parseHtml(text: string): Document {
  return new DOMParser().parseFromString(text, "text/html");
}

/**
 * One load in flight. `invalidate` marks it stale (by any of its URLs) so its completion does not
 * re-cache data from before the invalidation, while the caller still gets the parsed result.
 */
interface LiveLoad<T> {
  promise: Promise<T>;
  stale: boolean;
  keys: Set<string>;
  /**
   * Invalidation counter when this load started; a later invalidation of any of its URLs (including
   * a final URL learned mid-flight) bars its result from the cache.
   */
  startSeq: number;
}

/**
 * One shared document load. Its transport runs under its own controller, never a caller's signal:
 * callers abandon waits through `waitFor`, and only the creator abandoning as the sole waiter
 * aborts the shared request.
 */
interface DocLoad extends LiveLoad<HtmlResponse> {
  controller: AbortController;
  waiters: number;
}

/** One shared viewer load: a prefetch may own it, and a navigation may join it. */
interface InFlightPage extends LiveLoad<PageData> {
  controller: AbortController;
  /** An ordinary caller joined, so cancelling the warm must not abort the shared transport. */
  protected: boolean;
  detach: () => void;
}

/** Build a loader around a transport and an HTML parser, with its caches and typed failures. */
export function createPageLoader(deps: PageLoaderDeps): PageLoader {
  // Documents are keyed by requested URL and, when a redirect lands elsewhere, by the final URL
  // too (two plain LRU entries for one document). Pages likewise: requested and viewer URL.
  const documents = createLru<string, HtmlResponse>(DOC_CACHE_LIMIT);
  const pages = createLru<string, PageData>(PAGE_CACHE_LIMIT);
  // One request per URL: concurrent callers join the load already in flight instead of opening
  // the same page a second time.
  const docInFlight = new Map<string, DocLoad>();
  const inFlight = new Map<string, InFlightPage>();
  // Every load in flight, so `invalidate` can stale them by any of their URLs.
  const liveLoads = new Set<LiveLoad<unknown>>();
  // Cache guards carried outside a joinable load (the nl retry): pruning must treat their start
  // like a live load's, or a bar recorded in the gap after the inner load unregisters is lost.
  const cacheGuards = new Set<{ startSeq: number }>();
  // Invalidations recorded by sequence number (capped): a load that started before its final
  // URL was known can still be barred from caching when that URL is invalidated mid-flight.
  const invalidations = new Map<string, number>();
  let invalidationSeq = 0;
  // Requested<->final URL pairings for cached entries, so `invalidate` can drop an entry whose
  // requested key was already evicted but whose final-URL key survived (capped, FIFO).
  const aliases = new Map<string, string>();

  function register<T extends LiveLoad<unknown>>(load: T): T {
    liveLoads.add(load);
    return load;
  }

  function rememberInvalidation(url: string): void {
    invalidationSeq += 1;
    invalidations.delete(url);
    invalidations.set(url, invalidationSeq);
    // A bar only matters while a load that started before it is still in flight: prune every bar
    // at or before the oldest live load's start (all of them when nothing is in flight), instead
    // of forgetting by count and silently un-barring a load that is still running.
    let oldestStart = Number.POSITIVE_INFINITY;
    for (const load of liveLoads) {
      oldestStart = Math.min(oldestStart, load.startSeq);
    }
    for (const guard of cacheGuards) {
      oldestStart = Math.min(oldestStart, guard.startSeq);
    }
    for (const [key, seq] of invalidations) {
      if (seq <= oldestStart) {
        invalidations.delete(key);
      }
    }
  }

  function wasInvalidatedAfter(keys: ReadonlySet<string>, startSeq: number): boolean {
    for (const key of keys) {
      if ((invalidations.get(key) ?? 0) > startSeq) {
        return true;
      }
    }
    return false;
  }

  function rememberAlias(first: string, second: string): void {
    if (first === second) {
      return;
    }
    // Unlink any previous pairing for either key first, so a re-pairing cannot leave a stale
    // reverse link pointing at a partner that has moved on.
    for (const key of [first, second]) {
      const partner = aliases.get(key);
      if (partner !== undefined) {
        aliases.delete(key);
        if (aliases.get(partner) === key) {
          aliases.delete(partner);
        }
      }
    }
    aliases.set(first, second);
    aliases.set(second, first);
    // Evict whole pairs: deleting one direction would orphan the reverse pairing.
    while (aliases.size > 64) {
      const oldest = aliases.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      const partner = aliases.get(oldest);
      aliases.delete(oldest);
      if (partner !== undefined) {
        aliases.delete(partner);
      }
    }
  }

  /**
   * Join a shared document load. Every caller waits through `waitFor`, so abandoning never disturbs
   * the others; the creator (sole waiter) additionally aborts the transport.
   */
  function joinDocumentLoad(
    entry: DocLoad,
    signal: AbortSignal | undefined,
    owns: boolean,
  ): Promise<HtmlResponse> {
    entry.waiters += 1;
    let released = false;
    let detachAbort: (() => void) | null = null;
    const release = (): void => {
      if (!released) {
        released = true;
        entry.waiters -= 1;
        detachAbort?.();
      }
    };
    void entry.promise.then(release, release);
    if (signal !== undefined) {
      detachAbort = attachAbort(signal, () => {
        release();
        if (owns && entry.waiters === 0) {
          entry.controller.abort(signal.reason);
        }
      });
    }
    return waitFor(entry.promise, signal);
  }

  function unregister<T>(load: LiveLoad<T>): void {
    liveLoads.delete(load);
  }

  function cachePage(
    data: PageData,
    requestedUrl: string,
    load?: { stale?: boolean; keys: ReadonlySet<string>; startSeq: number },
  ): PageData {
    if (
      load?.stale === true ||
      (load !== undefined && wasInvalidatedAfter(load.keys, load.startSeq))
    ) {
      // An invalidated load still hands its data to its caller; it just must not overwrite the
      // cache a post-mutation refetch is about to fill.
      return data;
    }
    pages.set(requestedUrl, data);
    if (data.viewerUrl !== requestedUrl) {
      pages.set(data.viewerUrl, data);
      rememberAlias(requestedUrl, data.viewerUrl);
    }
    log("cached viewer", data.viewerUrl, "| img:", data.imgSrc, "| nl:", data.nlToken);
    return data;
  }

  function loadDocument(url: string, options: DocumentOptions = {}): Promise<HtmlResponse> {
    if (!options.fresh) {
      const cached = documents.get(url);
      if (cached) {
        log("html cache hit", url);
        return Promise.resolve(cached);
      }
    }

    const pending = docInFlight.get(url);
    // A fresh read never joins a load already running: that load predates whatever made this
    // caller ask again (typically a mutation), so it serves pre-mutation data even though it
    // has not landed yet. An invalidated load is stale for the same reason.
    if (pending && !pending.stale && !options.fresh) {
      log("joining document fetch →", url);
      return joinDocumentLoad(pending, options.signal, false);
    }

    const { promise, resolve, reject } = Promise.withResolvers<HtmlResponse>();
    const entry = register<DocLoad>({
      promise,
      stale: false,
      keys: new Set([url]),
      startSeq: invalidationSeq,
      controller: new AbortController(),
      waiters: 0,
    });
    docInFlight.set(url, entry);

    void (async () => {
      try {
        const response = await deps.request(url, {
          priority: options.priority ?? "navigation",
          signal: entry.controller.signal,
        });

        const finalUrl = response.url || url;
        const text = response.text;
        entry.keys.add(finalUrl);

        // Classify every response before its status. A non-2xx throttle rejects and purges; a
        // throttle phrase on a 2xx page only purges — legitimate pages quote the phrase, so
        // the page itself stands or falls by the checks below.
        const kind = classifyResponse(response.status, text);
        noteThrottleKind(kind, text, {
          purge: deps.purgeQueue,
          noteThrottled: deps.noteThrottled,
        });
        if (!response.ok) {
          throw new HttpError(response.status, finalUrl);
        }
        if (!isHtmlResponse(response, text)) {
          throw new UnexpectedResponseError(finalUrl, text.slice(0, 256));
        }
        if (kind === "login") {
          throw new LoginRequiredError();
        }

        const doc = deps.parseHtml(text);

        if (isLoginPage(doc)) {
          throw new LoginRequiredError();
        }

        const result: HtmlResponse = { doc, url: finalUrl };
        if (
          options.cache !== false &&
          !entry.stale &&
          !wasInvalidatedAfter(entry.keys, entry.startSeq)
        ) {
          documents.set(url, result);
          if (finalUrl !== url) {
            documents.set(finalUrl, result);
            rememberAlias(url, finalUrl);
          }
        }
        resolve(result);
      } catch (error) {
        reject(error);
      } finally {
        unregister(entry);
        if (docInFlight.get(url) === entry) {
          docInFlight.delete(url);
        }
      }
    })();

    return joinDocumentLoad(entry, options.signal, true);
  }

  function fetchViewerPage(
    url: string,
    priority: PriorityClass,
    cancelSignal?: AbortSignal,
  ): InFlightPage {
    log("fetching viewer →", url);
    const controller = new AbortController();
    const { promise: fetched, resolve, reject } = Promise.withResolvers<PageData>();
    const entry: InFlightPage = {
      promise: fetched,
      controller,
      stale: false,
      keys: new Set([url]),
      startSeq: invalidationSeq,
      // A load nobody asked to own (a normal navigation) is never cancelled by someone else.
      protected: cancelSignal === undefined,
      detach: () => undefined,
    };
    register(entry);

    void (async () => {
      try {
        const { doc, url: finalUrl } = await loadDocument(url, {
          cache: false,
          priority,
          signal: controller.signal,
        });
        entry.keys.add(finalUrl);
        resolve(cachePage(deps.parseViewer(doc, finalUrl), url, entry));
      } catch (error) {
        reject(error);
      }
    })();

    const onAbort = (): void => {
      // A navigation joined this warm: its request must finish and cache, even if the prefetch
      // that started it has moved on.
      if (!entry.protected) {
        controller.abort(cancelSignal?.reason);
      }
    };
    if (cancelSignal !== undefined) {
      entry.detach = attachAbort(cancelSignal, onAbort);
    }

    // A failed load must not leave its rejection behind for the next caller.
    const tracked = fetched.finally(() => {
      entry.detach();
      unregister(entry);
      if (inFlight.get(url) === entry) {
        inFlight.delete(url);
      }
    });
    entry.promise = tracked;
    inFlight.set(url, entry);
    return entry;
  }

  return {
    document: loadDocument,

    async viewerPage(url, options = {}) {
      const cached = options.fresh === true ? undefined : pages.get(url);
      if (cached) {
        log("viewer cache hit", url);
        return cached;
      }

      let entry = inFlight.get(url);
      if (entry?.stale === true) {
        // Invalidated since it started: its data predates the mutation, so fetch afresh.
        entry = undefined;
      }
      if (entry) {
        log("joining viewer fetch →", url);
        if (options.cancel !== true) {
          // The navigation now owns the outcome; cancelling the prefetch must not abort it.
          entry.protected = true;
        }
      } else {
        entry = fetchViewerPage(
          url,
          options.priority ?? "facing",
          options.cancel === true ? options.signal : undefined,
        );
      }
      return waitFor(entry.promise, options.signal);
    },

    seedViewerPage(url, data) {
      cachePage(data, url);
    },

    invalidate(url) {
      rememberInvalidation(url);
      // Drop the entry under this key and under its alias (the final/viewer URL it landed on),
      // including an alias whose pairing key was already evicted from the plain LRU.
      const alias = aliases.get(url);
      const doc = documents.get(url);
      documents.delete(url);
      if (doc && doc.url !== url) {
        documents.delete(doc.url);
      }
      const page = pages.get(url);
      pages.delete(url);
      if (page && page.viewerUrl !== url) {
        pages.delete(page.viewerUrl);
      }
      if (alias !== undefined) {
        documents.delete(alias);
        pages.delete(alias);
        aliases.delete(url);
        aliases.delete(alias);
      }
      // Loads already in flight for this address (under any alias) must not re-cache on landing,
      // and must stop being joinable: the next caller starts the post-mutation fetch afresh.
      for (const load of liveLoads) {
        if (load.keys.has(url)) {
          load.stale = true;
        }
      }
      for (const [key, entry] of docInFlight) {
        if (entry.keys.has(url)) {
          docInFlight.delete(key);
        }
      }
      for (const [key, entry] of inFlight) {
        if (entry.keys.has(url)) {
          inFlight.delete(key);
        }
      }
    },

    async retryWithNl(page, { signal, priority } = {}) {
      if (page.nlToken === null || page.nlToken === "") {
        return null;
      }
      if (signal?.aborted) {
        return null;
      }
      // A navigation may have loaded this page while the speculative copy's image failed; the
      // newer parse is at least as good as anything this retry would fetch.
      const newer = pages.get(page.viewerUrl);
      if (newer !== undefined && newer !== page) {
        log("nl retry skipped, newer page cached", page.viewerUrl);
        return newer;
      }
      // Build through URL: concatenating `?nl=` by hand would put it inside a `#fragment`, where
      // the site never sees it, and the retry would silently fetch the limited page again.
      const retryUrl = new URL(page.viewerUrl);
      retryUrl.hash = "";
      retryUrl.search = `?nl=${encodeURIComponent(page.nlToken)}`;
      log("nl retry →", retryUrl.href);
      // The retry is not a joinable load, so it carries only the cache guard `cachePage`
      // checks: an invalidation of either URL while it flies bars its result from the cache.
      const guard = {
        keys: new Set([page.viewerUrl, retryUrl.href]),
        startSeq: invalidationSeq,
      };
      cacheGuards.add(guard);
      try {
        const { doc } = await loadDocument(retryUrl.href, {
          fresh: true,
          cache: false,
          priority: priority ?? "critical",
          signal,
        });
        return cachePage(deps.parseViewer(doc, page.viewerUrl), page.viewerUrl, guard);
      } catch (error) {
        // A cancelled retry (page teardown, prefetch moving on) is not a failure worth a warning.
        if (isCancelled(error)) {
          return null;
        }
        warn("nl retry fetch failed", error);
        return null;
      } finally {
        cacheGuards.delete(guard);
      }
    },
  };
}

/** Production loader: queued transport, browser parser, shared queue purge. */
export const loader: PageLoader = createPageLoader({
  request: (url, options) => net.fetch(url, options),
  parseHtml,
  parseViewer,
  purgeQueue: () => {
    // Keep critical work (every POST and a reader-initiated no-limit retry) and drop everything
    // below it: speculation, appends and background chrome. Priority cannot lie.
    net.purgeBelow("critical");
  },
  noteThrottled: () => net.noteThrottled(),
});
