import { fail, log } from "./log";
import { registerMenuCommands } from "./menu";
import { isLoginPage, isNotFoundPage } from "./parse/classify";
import { ParseMismatchError } from "./parse/errors";
import { galleryIdentity } from "./parse/url";
import { parseRoute, startLinkInterception } from "./router";
import { nativeUrl } from "./routes/identity";
import type { Route, RouteView, ShellHistoryState } from "./routes/types";
import { getSettings } from "./settings";
import { documentTitle, siteLabel } from "./site";
import { blockSiteAds } from "./site-ads";
import { onStorageFailure } from "./store";
import { loadTagIndex } from "./tags/tag-data";
import { shouldSaveData } from "./transport/connection";
import {
  HttpError,
  isAbortError,
  LoginRequiredError,
  RateLimitedError,
  RequestPurgedError,
} from "./transport/errors";
import { loader } from "./transport/loader";
import { showBanner } from "./ui/banner";
import { el, watchUserInput } from "./ui/dom";
import { loginGate } from "./ui/login-gate";
import type { ScrollAnchor } from "./ui/scroll-restore";
import { restoreScrollWhenReady } from "./ui/scroll-restore";
import { nativePageAction, statePanel } from "./ui/state-panel";
import { injectStyles, isAppStyle } from "./ui/styles";
import { showToast } from "./ui/toast";
import { renderTopbar, searchFrom } from "./ui/topbar";
import { createViewLifecycle } from "./view-lifecycle";
import type { ViewContext } from "./views/context";

export interface AppShell {
  /** Take over the current document when it is an owned route. */
  boot(): void;
}

/**
 * True when `next` changes only the fragment of `current`, so both address the same document.
 *
 * In-page anchors fire `popstate` without a document change; the browser owns that scroll.
 */
export function isFragmentOnlyChange(current: string, next: string): boolean {
  if (current === "") {
    return false;
  }
  try {
    const from = new URL(current);
    const to = new URL(next);
    return (
      from.origin === to.origin &&
      from.pathname === to.pathname &&
      from.search === to.search &&
      from.hash !== to.hash
    );
  } catch {
    return false;
  }
}

/**
 * Build the app shell around the route table.
 *
 * Boot, navigation, popstate and error rendering share this closure's navigation state. The shell
 * reads the browser globals directly, like every view; only the route table is injected, so tests
 * can serve fixture pages instead of fetching.
 */
/**
 * Whether a link is a page turn inside the gallery the reader is already reading.
 *
 * Paging through a gallery's thumbnails changes the address but not the view, so the reader keeps
 * the position they clicked from. Any other link is a new page and starts at the top, and a history
 * move to an earlier entry restores that entry's own saved position instead.
 */
function turnsPage(from: Route | null, to: Route): boolean {
  if (from?.kind !== "gallery" || to.kind !== "gallery") {
    return false;
  }
  const was = galleryIdentity(from.url);
  const now = galleryIdentity(to.url);
  return was !== null && now !== null && was.gid === now.gid && was.token === now.token;
}

export function createAppShell(routeView: (route: Route) => RouteView<unknown>): AppShell {
  const doc = document;
  const viewWindow = window;

  let viewHost: HTMLElement | null = null;
  let navController: AbortController | null = null;
  let navId = 0;
  let hiding = true;
  let stopScrollRestore: (() => void) | null = null;
  let stopNativeErrorGuard: (() => void) | null = null;
  let stopSiteAds: (() => void) | null = null;
  let booted = false;

  /** The mounted endless-scroll region's one-page fetch, registered through the view context. */
  let pageAdvance: (() => Promise<boolean>) | null = null;

  const registerPageAdvance = (next: () => Promise<boolean>): (() => void) => {
    pageAdvance = next;
    return () => {
      if (pageAdvance === next) {
        pageAdvance = null;
      }
    };
  };

  /** The mounted view's semantic-anchor capture, read when a history position is saved. */
  let scrollAnchorCapture: (() => ScrollAnchor | null) | null = null;

  const registerScrollAnchor = (capture: () => ScrollAnchor | null): (() => void) => {
    scrollAnchorCapture = capture;
    return () => {
      if (scrollAnchorCapture === capture) {
        scrollAnchorCapture = null;
      }
    };
  };

  function historyState(): ShellHistoryState {
    const state: unknown = history.state;
    if (typeof state !== "object" || state === null) {
      return {};
    }
    const record = state as Record<string, unknown>;
    const typed: ShellHistoryState = {};
    if (typeof record.eh === "boolean") {
      typed.eh = record.eh;
    }
    if (typeof record.scrollY === "number") {
      typed.scrollY = record.scrollY;
    }
    const anchor = record.anchor;
    if (
      typeof anchor === "object" &&
      anchor !== null &&
      "id" in anchor &&
      "top" in anchor &&
      typeof anchor.id === "string" &&
      /^[A-Za-z0-9_-]+$/.test(anchor.id) &&
      typeof anchor.top === "number" &&
      Number.isFinite(anchor.top)
    ) {
      typed.anchor = { id: anchor.id, top: anchor.top };
    }
    if (typeof record.fromGallery === "boolean") {
      typed.fromGallery = record.fromGallery;
    }
    return typed;
  }

  /**
   * Restore a history position while infinite scroll appends pages.
   *
   * The first render is only page one, so the saved target clamps until later pages arrive. User
   * input cancels the retries immediately; the next navigation also stops them.
   */
  function restoreScroll(y: number, anchor: ScrollAnchor | null): () => void {
    stopScrollRestore?.();
    let stopped = false;
    let stopRestore = (): void => undefined;
    let stopWatching: () => void = () => undefined;

    const stop = (): void => {
      if (stopped) {
        return;
      }
      stopped = true;
      stopRestore();
      stopWatching();
      if (stopScrollRestore === stop) {
        stopScrollRestore = null;
      }
    };

    stopRestore = restoreScrollWhenReady(y, {
      advance: () => pageAdvance?.() ?? Promise.resolve(false),
      // The anchor names its item by id; resolving reads its current box, so the restore follows
      // the item wherever reflow put it. Unresolved (not yet appended) falls back to the pixel.
      ...(anchor === null
        ? {}
        : {
            resolveAnchor: () => {
              const item = doc.querySelector<HTMLElement>(`[data-scroll-anchor="${anchor.id}"]`);
              if (item === null) {
                return null;
              }
              return Math.max(
                0,
                item.getBoundingClientRect().top + viewWindow.scrollY - anchor.top,
              );
            },
          }),
      scrollTo: (target) => viewWindow.scrollTo(0, target),
      scrollY: () => viewWindow.scrollY,
      scrollHeight: () => doc.documentElement.scrollHeight,
      frame: (callback) => viewWindow.requestAnimationFrame(callback),
      cancelFrame: (handle) => viewWindow.cancelAnimationFrame(handle),
      // Drop the input listeners as soon as the restore is done, not on the next mount.
      onDone: stop,
    });
    // A restore that finished without waiting for a frame has nothing to listen for.
    const isStopped = (): boolean => stopped;
    if (isStopped()) {
      return stop;
    }
    stopWatching = watchUserInput(viewWindow, stop);
    stopScrollRestore = stop;
    return stop;
  }

  // Only the host (this shell's own element) and the retrying restore (bound to this shell's
  // window and document) are overrides; every other step defaults inside the lifecycle.
  const lifecycle = createViewLifecycle({
    host: () => viewHost,
    restoreScroll,
  });

  function hideDocument(): void {
    const apply = (): void => {
      if (!hiding) {
        return;
      }
      const root: HTMLElement | null = doc.documentElement;
      // `documentElement` is null until the parser creates <html>, and this script runs at
      // document-start.
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!root) {
        setTimeout(apply, 0);
        return;
      }
      root.style.setProperty("visibility", "hidden", "important");
      // The theme's canvas colour (`--color-canvas` in tailwind.css); the stylesheet is not
      // injected yet at document-start, so the literal is only the pre-injection fallback and
      // the var takes over as soon as the app sheet lands.
      root.style.setProperty("background", "var(--color-canvas, #34353b)", "important");
    };
    apply();
  }

  /**
   * Keep the site's own image handlers from acting while its document is still being replaced.
   *
   * The viewer's page image carries `onerror="this.onerror=null; nl('…')"`, and `nl()` is a
   * full-page navigation to `?nl=<token>`. A request the old document started can fail after
   * takeover; without this guard its handler would reload the reader out from under the app. The
   * capture listener stops those errors at the window before they reach the element; `ensureShell`
   * removes it once the native nodes are gone and the app's own images (which need their error
   * handlers) exist.
   */
  function guardAgainstNativeImageErrors(): void {
    const guard = (event: Event): void => {
      const target = event.target;
      // Only the viewer's page image calls `nl()`; other scripts' image errors keep their
      // handlers.
      if (
        target instanceof Element &&
        target.localName === "img" &&
        (target.getAttribute("onerror") ?? "").includes("nl(")
      ) {
        event.stopImmediatePropagation();
      }
    };
    viewWindow.addEventListener("error", guard, true);
    stopNativeErrorGuard = () => {
      viewWindow.removeEventListener("error", guard, true);
      stopNativeErrorGuard = null;
    };
  }

  /** True when a handler property still holds the site's script, not another userscript. */
  function isNativeHandler(handler: unknown, marker: string): boolean {
    return typeof handler === "function" && handler.toString().includes(marker);
  }

  /**
   * Detach the site's document-level handlers before its nodes disappear.
   *
   * The viewer script sets `window.onresize`, `window.onpopstate` and `document.onkeydown`; all
   * three then dereference elements this app removes, and its popstate handler would issue a
   * `showpage` request for the app's own history entries (and navigate on the response). Clearing
   * the properties leaves the site's script inert while the app's `addEventListener` handlers take
   * over; handlers installed by other userscripts are left alone.
   */
  function detachNativePage(): void {
    if (isNativeHandler(viewWindow.onresize, "update_window_extents")) {
      viewWindow.onresize = null;
    }
    if (isNativeHandler(viewWindow.onpopstate, "apply_json_state")) {
      viewWindow.onpopstate = null;
    }
    if (isNativeHandler(doc.onkeydown, "holdingOverrideKey")) {
      doc.onkeydown = null;
    }
    if (isNativeHandler(doc.onkeyup, "holdingOverrideKey")) {
      doc.onkeyup = null;
    }
    // The page image still has `onerror="…nl('…')"` and an in-flight request; dropping the source
    // cancels the duplicate fetch the app is about to make itself.
    for (const image of doc.querySelectorAll<HTMLImageElement>("#i3 img, #img")) {
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("src");
    }
  }

  function revealDocument(): void {
    hiding = false;
    // Boots that fall back to the site's own page must leave its handlers alone.
    stopNativeErrorGuard?.();
    const root: HTMLElement | null = doc.documentElement;
    // See `hideDocument`: the document may still lack <html> at this point.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!root) {
      return;
    }
    root.style.removeProperty("visibility");
    root.style.removeProperty("background");
  }

  function ensureShell(): void {
    if (viewHost) {
      return;
    }

    // We own the document now; EH's stylesheet would only fight our layout. The app's own sheet was
    // injected before the route parse, so the sweep must spare it.
    for (const node of doc.head.querySelectorAll('link[rel="stylesheet"], style')) {
      if (!isAppStyle(node)) {
        node.remove();
      }
    }

    // The legacy site has no viewport meta, so mobile browsers would lay out at 980px and ignore
    // every responsive rule in the app.
    if (!doc.querySelector('meta[name="viewport"]')) {
      doc.head.append(
        el("meta", { name: "viewport", content: "width=device-width, initial-scale=1" }),
      );
    }

    // Thumbnails come from a separate image host; opening the connection alongside the shell saves
    // a handshake before the first page's images arrive.
    if (!doc.querySelector('link[rel="preconnect"][href="https://ehgt.org"]')) {
      doc.head.append(el("link", { rel: "preconnect", href: "https://ehgt.org", crossorigin: "" }));
    }

    // The parsed data is in hand and the native DOM is about to go: retire the site's handlers and
    // its pending images first, so a late load/error cannot act on nodes that no longer exist.
    stopNativeErrorGuard?.();
    detachNativePage();

    // The site's own document and scripts are gone with the body below; keeping the document-wide
    // observer would inspect every change the app makes for the rest of its life.
    stopSiteAds?.();
    stopSiteAds = null;

    doc.body.replaceChildren();
    doc.body.className = "eh-body";
    doc.body.removeAttribute("style");

    viewHost = el("main", { id: "eh-view", tabindex: "-1" });
    const root = el("div", { id: "eh-root" }, viewHost);
    const skip = el("a", { class: "eh-skip", href: "#eh-view" }, "Skip to content");
    skip.addEventListener("click", (event) => {
      // A hash jump scrolls but leaves focus where it was, which defeats the link.
      event.preventDefault();
      viewHost?.focus({ preventScroll: true });
      viewWindow.scrollTo(0, 0);
    });

    doc.body.append(
      skip,
      root,
      el("div", { id: "eh-loading", class: "eh-loading", "aria-hidden": "true" }),
    );

    startLinkInterception(navigate, doc);
    viewWindow.addEventListener("popstate", onPopState);
    registerMenuCommands();
  }

  /**
   * The one boot-failure decision: a parse mismatch hands the tab to the site's own page, a login
   * wall gets a shell of its own so the signed-out first load is not stuck behind the site's wall,
   * and anything else reveals the document as-is.
   */
  function failBoot(error: unknown, route: Route): void {
    fail("startup failed", error);
    if (error instanceof ParseMismatchError) {
      revealDocument();
      location.replace(nativeUrl(location.href));
      return;
    }
    if (error instanceof LoginRequiredError) {
      ensureShell();
      errorView(error, route);
    }
    revealDocument();
  }

  function setLoading(active: boolean): void {
    doc.body.classList.toggle("is-loading", active);
    if (active) {
      viewHost?.setAttribute("aria-busy", "true");
    } else {
      viewHost?.removeAttribute("aria-busy");
    }
  }

  // Card-intent warming: a hovered or focused gallery loads at the lowest priority into the
  // loader cache, where a real navigation joins it instead of refetching. Speculation stays
  // behind the same data-saver gate as reader prefetch, and at most a few run at once.
  const warming = new Set<string>();
  function warmGallery(url: string): void {
    const identity = galleryIdentity(url);
    if (identity === null) {
      return;
    }
    const key = `${identity.gid}/${identity.token}`;
    if (warming.has(key) || warming.size >= 4) {
      return;
    }
    if (document.hidden || shouldSaveData(getSettings().dataSaver)) {
      return;
    }
    warming.add(key);
    loader
      .document(url, { priority: "prefetch" })
      .catch(() => {})
      .finally(() => {
        warming.delete(key);
      });
  }

  function viewContext(route: Route, signal: AbortSignal): ViewContext {
    return {
      signal,
      fromGallery: historyState().fromGallery === true,
      navigate,
      replaceHash: (hash) => {
        const url = new URL(location.href);
        url.hash = hash;
        history.replaceState({ ...historyState(), eh: true }, "", url.href);
      },
      warm: warmGallery,
      reload: () => {
        void transition(route, viewWindow.scrollY, { fresh: true });
      },
      invalidate: () => {
        routeView(route).invalidate(route);
      },
      setLeaveGuard: (guard) => {
        lifecycle.setLeaveGuard(guard);
      },
      registerPageAdvance,
      registerScrollAnchor,
      cancelScrollRestore: () => {
        lifecycle.cancelScrollRestore();
      },
    };
  }

  function present(
    route: Route,
    view: RouteView<unknown>,
    data: unknown,
    scrollY: number | null | undefined,
    focus = false,
    anchor: ScrollAnchor | null = null,
  ): void {
    lifecycle.mount({
      route,
      title: view.title(data),
      // Omitting the position is what tells the lifecycle to leave the scroll where it is.
      ...(scrollY === undefined ? {} : { scrollY }),
      scrollAnchor: anchor,
      focus,
      render: (host, signal) => {
        view.render(host, data, viewContext(route, signal), route);
      },
    });
  }

  function errorView(error: unknown, route: Route): void {
    if (!viewHost) {
      return;
    }

    let title = "Something went wrong";
    let message: string;
    let detail: string | undefined;

    if (error instanceof RateLimitedError) {
      title = "Rate limited";
      message = "The site is throttling requests from this connection. Wait a moment, then retry.";
      showBanner(error.text);
    } else if (error instanceof RequestPurgedError) {
      title = "Requests paused";
      message =
        "The site is throttling requests from this connection, so this page was not loaded. " +
        "Wait a moment, then retry.";
    } else if (error instanceof LoginRequiredError) {
      title = "Sign in required";
      message = `This page is not available to guests. Sign in to ${siteLabel()} and try again.`;
    } else if (error instanceof HttpError && error.status === 404) {
      title = "Page not found";
      message = "The site does not serve this page. It may have moved, or the link may be wrong.";
    } else if (error instanceof HttpError) {
      message = `The site answered with an error (HTTP ${error.status}).`;
    } else if (!navigator.onLine) {
      title = "You appear to be offline";
      message = "Check your connection, then retry.";
    } else {
      // The raw text ("Failed to fetch", a parser stack) belongs in the console, not on screen.
      fail("unhandled route error", error);
      message = "The page could not be loaded. Retry, or open the site's own version below.";
      detail = "If this keeps happening, the site layout may have changed.";
    }

    const native = nativeUrl(route.url);
    const pageTitle = documentTitle(title);

    if (error instanceof LoginRequiredError) {
      lifecycle.mount({
        route,
        title: pageTitle,
        focus: true,
        render: (host, signal) => {
          host.append(errorHeader(signal), loginGate({ title, message, nativeHref: native }));
        },
      });
      return;
    }

    lifecycle.mount({
      route,
      title: pageTitle,
      focus: true,
      render: (host, signal) => {
        host.append(
          errorHeader(signal),
          statePanel({
            tone: "error",
            headingLevel: 1,
            title,
            text: message,
            detail,
            actions: [
              {
                label: "Retry",
                primary: true,
                onClick: () => {
                  void transition(parseRoute(location.href, location.href), null);
                },
              },
              nativePageAction(native),
            ],
          }),
        );
      },
    });
  }

  function saveScroll(): void {
    const anchor = scrollAnchorCapture?.() ?? null;
    history.replaceState(
      // An explicit null overwrites any anchor an earlier save captured for this entry.
      { ...historyState(), eh: true, scrollY: viewWindow.scrollY, anchor },
      "",
      location.href,
    );
  }

  async function transition(
    route: Route,
    scrollY: number | null | undefined,
    options: { fresh?: boolean; anchor?: ScrollAnchor | null } = {},
  ): Promise<void> {
    const id = ++navId;
    navController?.abort();
    navController = new AbortController();
    setLoading(true);

    try {
      const view = routeView(route);
      const data = await view.load(route, navController.signal, options);
      if (id !== navId) {
        return;
      }
      present(route, view, data, scrollY, true, options.anchor ?? null);
    } catch (error) {
      if (id !== navId || isAbortError(error)) {
        return;
      }
      if (error instanceof ParseMismatchError) {
        // The owned view cannot trust this document. Replace the entry with the site's own page so
        // the back button cannot land on the owned URL and fall back again.
        fail("parse mismatch, opening the native page", error);
        location.replace(nativeUrl(route.url));
        return;
      }
      fail("navigation failed", error);
      errorView(error, route);
    } finally {
      if (id === navId) {
        setLoading(false);
      }
    }
  }

  /** The site header for pages the shell draws itself. */
  function errorHeader(signal: AbortSignal): HTMLElement {
    return renderTopbar({ onSearch: searchFrom(navigate), chips: "none", signal });
  }

  function navigate(url: string, options: { replace?: boolean } = {}): void {
    const route = parseRoute(url, location.href);
    if (!lifecycle.guard()) {
      return;
    }

    if (route.kind === "native") {
      location.assign(url);
      return;
    }

    const replace = options.replace === true;
    const prepared = routeView(route).prepare(route, {
      previous: lifecycle.currentRoute(),
      replace,
      previousState: historyState(),
    });
    saveScroll();
    // A page turn inside the gallery the reader is already in keeps their place, so the pager stays
    // where they clicked it; the new entry records the position it kept. Every other link starts at
    // the top, which is what a different page expects. The position is restored after the render
    // rather than left alone: mounting empties the host, and a document that momentarily has no
    // height clamps the offset to the top before the new page arrives.
    const keepPlace = turnsPage(lifecycle.currentRoute(), prepared.route);
    const place = keepPlace ? viewWindow.scrollY : 0;
    const state = { eh: true, scrollY: place, ...prepared.state };
    if (replace) {
      history.replaceState(state, "", prepared.route.url);
    } else {
      history.pushState(state, "", prepared.route.url);
    }

    void transition(prepared.route, keepPlace ? place : null);
  }

  function onPopState(event: PopStateEvent): void {
    const currentUrl = lifecycle.currentRoute()?.url ?? "";
    const route = parseRoute(location.href, location.href);
    if (route.kind === "native") {
      // Back or forward onto an entry the app does not own would unload the document, so the
      // view's leave guard runs before the browser is allowed to reload it.
      if (!lifecycle.guard()) {
        history.pushState(event.state, "", currentUrl);
        return;
      }
      location.reload();
      return;
    }

    // A `#section` jump fires popstate without changing the document. Re-rendering would refetch,
    // replace the section node and scroll back to the top.
    if (isFragmentOnlyChange(currentUrl, location.href)) {
      return;
    }

    // A view with unsaved state keeps the entry it already renders.
    if (!lifecycle.guard()) {
      history.pushState(event.state, "", currentUrl);
      return;
    }

    const prepared = routeView(route).prepare(route, {
      previous: lifecycle.currentRoute(),
      replace: false,
      previousState: historyState(),
    });
    if (prepared.route.url !== location.href) {
      history.replaceState(event.state, "", prepared.route.url);
    }
    void transition(prepared.route, historyState().scrollY ?? 0, {
      anchor: historyState().anchor ?? null,
    });
  }

  /** Run a warm-up once the browser is idle; engines without the API get a task instead. */
  function whenIdle(callback: () => void): void {
    // Safari (and test doubles) can lack the API even though the DOM types require it.
    const idle = Reflect.get(viewWindow, "requestIdleCallback") as
      ((run: () => void) => number) | undefined;
    if (idle !== undefined) {
      idle.call(viewWindow, callback);
      return;
    }
    setTimeout(callback, 0);
  }

  function startOwned(initialRoute: Route): void {
    const view = routeView(initialRoute);

    // Start the app's sheet parsing before the parse and render below; `ensureShell` spares it when
    // it removes the site's own sheets.
    injectStyles();

    if (isLoginPage(doc)) {
      throw new LoginRequiredError();
    }

    // A host that does not serve this path hands us its own 404 page instead of an HTTP error.
    if (isNotFoundPage(doc)) {
      ensureShell();
      errorView(new HttpError(404, location.href), initialRoute);
      revealDocument();
      return;
    }

    const initial = view.parse(doc, initialRoute);
    view.seed(initialRoute, initial);
    ensureShell();
    // The shell owns the body now, so a refused write can be reported instead of vanishing.
    // The store emits on every refusal; the reader is told once per session.
    let storageWarned = false;
    onStorageFailure(() => {
      if (storageWarned) {
        return;
      }
      storageWarned = true;
      showToast("Browser storage rejected a save; changes may be lost.");
    });
    history.replaceState({ eh: true, scrollY: 0 }, "", location.href);
    try {
      present(initialRoute, view, initial, 0, false);
    } catch (error) {
      fail("initial render failed", error);
      errorView(error, initialRoute);
    }
    revealDocument();
    // Warm the full vocabulary so the first focus on the search field is not limited to the core.
    // The download is large, so it waits until the boot render has the browser's idle time, and a
    // metered connection keeps the embedded core instead.
    const settings = getSettings();
    if (settings.tagSuggestions && !shouldSaveData(settings.dataSaver)) {
      whenIdle(() => {
        void loadTagIndex().catch((error: unknown) => log("tag index prefetch failed", error));
      });
    }
    log("ready", settings.fitHeight ? "fit-height" : "natural-width");
  }

  return {
    boot(): void {
      if (booted) {
        return;
      }
      const route = parseRoute(location.href, location.href);
      if (route.kind === "native") {
        return;
      }
      booted = true;

      // Native routes keep the site's own page, ads included; owned routes do not need its loader.
      stopSiteAds = blockSiteAds();
      hideDocument();
      guardAgainstNativeImageErrors();

      // The row decides whether this document can render or the browser must load another address
      // first: a bare listing needs its remembered filters, and a range starts at the site cursor.
      const prepared = routeView(route).prepare(route, {
        previous: null,
        replace: true,
        previousState: {},
      });
      if (prepared.bootUrl !== null) {
        location.replace(prepared.bootUrl);
        return;
      }

      const start = (): void => {
        try {
          startOwned(prepared.route);
        } catch (error) {
          failBoot(error, prepared.route);
        }
      };

      if (doc.readyState === "loading") {
        doc.addEventListener("DOMContentLoaded", start, { once: true });
      } else {
        start();
      }
    },
  };
}
