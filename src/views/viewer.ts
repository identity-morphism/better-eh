import {
  adoptImage,
  isImageCached,
  preloadImage,
  releaseVisibleImages,
  setImagePage,
} from "../fetch/images";
import { createPrefetcher } from "../fetch/prefetch";
import { setGalleryAnchor } from "../gallery-anchor";
import { log } from "../log";
import { parseGalleryPage } from "../parse/gallery";
import { assertGalleryPage } from "../parse/sanity";
import { createReaderNavigation } from "../reader-navigation";
import { nativeUrl } from "../routes/identity";
import { getSettings, onSettingsChange, updateSetting } from "../settings";
import shellHtml from "../shell.html" with { type: "text" };
import { networkByteBudget, shouldSaveData } from "../transport/connection";
import type { PageLoader } from "../transport/loader";
import { loader } from "../transport/loader";
import { net } from "../transport/queue";
import type { PageData } from "../types";
import { copyText, whenAborted } from "../ui/dom";
import { bindPageJump, loadedThumbs, resolvePageHref } from "../ui/page-jump";
import { createThumbRail } from "../ui/thumb-rail";
import type { ThumbMark } from "../ui/thumb-rail";
import { displayTitlePrimary, titleNodes } from "../ui/title";
import { showToast } from "../ui/toast";
import { applyViewMode } from "../view-mode";
import { ZoomController } from "../zoom";
import type { ViewContext } from "./context";
import { createViewerGestures } from "./viewer-gestures";
import { createViewerHud } from "./viewer-hud";
import { installViewerKeys } from "./viewer-keys";
import { bindLayoutMenu } from "./viewer-layout";
import { lookupViewerShell } from "./viewer-shell";
import { createSlideshow } from "./viewer-slideshow";
import type { Slideshow } from "./viewer-slideshow";

/** A cached image paints inside this window; only a real wait earns the loading panel. */
const LOADING_DELAY_MS = 150;

/** Loader seams the reader mount uses; each field defaults to the shared loader singleton. */
export interface ViewerDeps {
  viewerPage?: PageLoader["viewerPage"];
  retryWithNl?: PageLoader["retryWithNl"];
  document?: PageLoader["document"];
  hasSpareSlot?: () => boolean;
}

/** Mount the full-screen reader for one viewer page. */
export function mountViewer(
  host: HTMLElement,
  pageData: PageData,
  ctx: ViewContext,
  deps: ViewerDeps = {},
): void {
  const viewerPage = deps.viewerPage ?? ((url, options) => loader.viewerPage(url, options));
  const retryWithNl = deps.retryWithNl ?? ((page, options) => loader.retryWithNl(page, options));
  const loadDocument = deps.document ?? ((url, options) => loader.document(url, options));
  const hasSpareSlot = deps.hasSpareSlot ?? (() => net.hasSpareSlot());

  host.innerHTML = shellHtml;

  const ui = lookupViewerShell(host);

  // The prefetcher keeps decoded pages as hidden images. Adopt the element itself for the page
  // about to be shown: moving a decoded image paints immediately, while pointing the shell's
  // empty element at the same URL makes the browser decode again and flash the canvas first.
  if (getSettings().readerMode !== "continuous") {
    ui.elImg = adoptImage(ui.elImg, pageData.imgSrc ?? "", pageData.pageNum);
  }
  setImagePage(pageData.pageNum);

  // One window owner per mount: a remount replaces it outright, and this view's abort cancels it
  // without touching any other instance. The deps read settings and queue state lazily.
  const prefetcher = createPrefetcher({
    viewerPage,
    preloadImage,
    retryWithNl,
    hasSpareSlot,
    prefetchCount: () => getSettings().prefetchCount,
    byteBudget: () => networkByteBudget(),
    imageCached: isImageCached,
    saveData: () => shouldSaveData(getSettings().dataSaver),
    clock: {
      setTimeout: (callback, delayMs) => window.setTimeout(callback, delayMs),
      clearTimeout: (handle) => window.clearTimeout(handle),
    },
  });

  /** One warm per page URL: a retry can hand back a new object for the same page. */
  let warmedUrl: string | null = null;
  const warmCurrent = (page: PageData): void => {
    if (page.viewerUrl === warmedUrl) {
      return;
    }
    warmedUrl = page.viewerUrl;
    setImagePage(page.pageNum);
    prefetcher.warm(page);
    const plan = prefetcher.plan();
    log("prefetch plan", page.counterText, plan.forward, plan.backward);
  };

  let loadingTimer: number | undefined;
  let loadingFor: string | null = null;

  const hideLoading = (): void => {
    if (loadingTimer !== undefined) {
      window.clearTimeout(loadingTimer);
      loadingTimer = undefined;
    }
    loadingFor = null;
    ui.elLoading.hidden = true;
  };

  /** Arm the panel after a short grace period, so an already-cached page never flashes it. */
  const showLoading = (page: PageData | null, text = "Loading page"): void => {
    loadingFor = page?.viewerUrl ?? null;
    ui.elLoadingText.textContent = page === null ? text : `${text} ${page.counterText}`;
    if (!ui.elLoading.hidden || loadingTimer !== undefined) {
      return;
    }
    loadingTimer = window.setTimeout(() => {
      loadingTimer = undefined;
      ui.elLoading.hidden = false;
    }, LOADING_DELAY_MS);
  };

  const setHelp = (open: boolean): void => {
    // Read focus before hiding: hiding the focused panel drops focus to <body> synchronously,
    // after which the restore below would never see it (the popover trap in popover.ts).
    const hadFocus = !open && ui.elHelp.contains(document.activeElement);
    ui.elHelp.hidden = !open;
    ui.elHelpButton.setAttribute("aria-expanded", String(open));
    if (open) {
      // Focus the panel: opening it by keyboard or touch must not stay silent to AT, and
      // Escape (handled globally) returns focus to the button below.
      ui.elHelp.focus();
    } else if (hadFocus) {
      ui.elHelpButton.focus();
    }
  };

  let activeMode = getSettings().readerMode;

  const hud = createViewerHud(ui, { onWarm: warmCurrent });

  const hideError = (): void => {
    ui.elError.hidden = true;
  };

  // Filled in below, once the slideshow exists; `showError` only runs on a mounted page.
  const slideshowRef: { current: Slideshow | null } = { current: null };

  // Filled in below, once the thumb rail exists; page turns sync it through the HUD callback.
  let syncThumbs: () => void = () => undefined;
  const thumbRailRef: { sync: (pageNum: number) => void } = { sync: () => undefined };

  const showError = (page: PageData): void => {
    // A running slideshow moves past a broken page at once instead of parking on this panel
    // until the next tick; the last page keeps the panel (see `skipFailed`).
    if (slideshowRef.current?.skipFailed() === true) {
      hideLoading();
      return;
    }
    hideLoading();
    ui.elErrorText.textContent = `Page ${page.counterText} could not be loaded.`;
    // Retry cannot help when the page carries no `nl` token, so the native view is the way out.
    ui.elErrorNative.href = nativeUrl(page.viewerUrl);
    ui.elErrorNative.textContent = "Open native page";
    ui.elError.hidden = false;
    // `role="alert"` announces but never moves focus, so focus Retry directly instead of
    // leaving keyboard users to hunt for it.
    ui.elErrorRetry.focus();
  };

  const navigation = createReaderNavigation({
    signal: ctx.signal,
    navigate: ctx.navigate,
    toast: showToast,
    mainImage: ui.elImg,
    spreadImage: ui.elSpread,
    spreadWrap: ui.elWrap,
    continuousContainer: ui.elContinuous,
    onHud: (state) => {
      hud.apply(state);
      thumbRailRef.sync(state.page.pageNum);
    },
    onSurfaceChange: () => {
      zoom.syncSurface();
    },
    onImageLoaded: (page) => {
      // A spread companion loads after the main page; only the page the panel waits on clears it.
      if (loadingFor === null || page.viewerUrl === loadingFor) {
        hideLoading();
      }
      hideError();
      log("image displayed", page.imgSrc);
    },
    onImageError: showError,
    zoomLevel: () => zoom.getZoomLevel(),
    viewerPage,
    retryWithNl,
    registerPageAdvance: ctx.registerPageAdvance,
  });

  const zoom = new ZoomController(
    ui.elReader,
    () => navigation.surface().element,
    () => getSettings().fitHeight,
    ctx.signal,
    (level) => navigation.upgrade(level),
  );

  const updateTitleWidth = (): void => {
    const viewportWidth = window.innerWidth;
    const maxWidth = getSettings().fitHeight
      ? Math.max(220, (viewportWidth - ui.elImg.clientWidth) / 2 - 30)
      : Math.min(760, viewportWidth * 0.62);
    ui.elTitle.style.maxWidth = `${maxWidth}px`;
  };

  /** Reload the visible image, bypassing the browser cache (native `R` / "Reload broken image"). */
  const reloadImage = (): void => {
    if (!navigation.reload()) {
      return;
    }
    hideError();
    showToast("Reloading image");
  };

  /**
   * Refetch the page through the site's `nl` token, the way its own "Reload broken image" works.
   * When there is no token (or the refetch fails), show the image again instead of leaving the
   * error panel's Retry button inert; the image's own ladder reports a second failure.
   */
  const retryPage = (): void => {
    const page = navigation.currentPage();
    void (async () => {
      hideError();
      showLoading(page, "Retrying page");
      const retried = await retryWithNl(page, { signal: ctx.signal });
      if (ctx.signal.aborted) {
        return;
      }
      if (retried) {
        render(retried);
        return;
      }
      navigation.retryMain();
    })();
  };

  const go = (direction: "prev" | "next"): void => {
    slideshow.restart();
    navigation.go(direction);
  };

  const goEnd = (direction: "first" | "last"): void => {
    slideshow.restart();
    navigation.goEnd(direction);
  };

  const slideshow = createSlideshow({
    button: ui.elSlideshow,
    signal: ctx.signal,
    nextHref: () => navigation.currentPage().nextHref,
    goNext: () => go("next"),
  });
  slideshowRef.current = slideshow;

  function render(data: PageData): void {
    ui.elTitle.replaceChildren(titleNodes(data.galleryTitle));
    hud.syncCounter(data);
    thumbRailRef.sync(data.pageNum);
    ui.elFileInfo.textContent = data.fileInfo.label;
    ui.elGallery.hidden = data.galleryHref === null;
    ui.elGallery.href = data.galleryHref ?? "";
    ui.elOriginal.hidden = data.originalHref === null;
    ui.elOriginal.href = data.originalHref ?? "";
    ui.elForum.hidden = data.forumHref === null;
    ui.elForum.href = data.forumHref ?? "";
    ui.elSearch.hidden = data.searchHref === null;
    ui.elSearch.href = data.searchHref ?? "";
    if (data.nextHref === null && slideshow.active) {
      slideshow.stop("Last page");
    }
    ui.elImg.alt = `${displayTitlePrimary(data.galleryTitle)} — page ${data.counterText}`;
    hideError();

    // Continuous mode reports each stacked page with its own inline placeholder instead.
    if (navigation.continuous) {
      hideLoading();
    } else {
      showLoading(data);
    }

    // The active adapter owns which surface loads the page: the main image, the spread pair, or
    // the stack's first entry.
    navigation.show(data);

    if (!getSettings().fitHeight && !navigation.continuous) {
      window.scrollTo(0, 0);
    }
    log("rendered", data.counterText);
  }

  const gestures = createViewerGestures({
    reader: ui.elReader,
    signal: ctx.signal,
    zoom,
    continuous: () => navigation.continuous,
    swipeIntent: (dx, minDistance, direction) => navigation.swipeIntent(dx, minDistance, direction),
    clickIntent: (ratio, direction) => navigation.clickIntent(ratio, direction),
    go,
  });
  applyViewMode(document.body, {
    viewer: true,
    fitHeight: getSettings().fitHeight,
    cursorHidden: gestures.cursorHidden(),
    readerMode: getSettings().readerMode,
    readingDirection: getSettings().readingDirection,
  });
  ui.elContinuous.style.setProperty("--reader-gap", `${getSettings().gap}px`);
  render(pageData);
  window.addEventListener("scroll", () => navigation.handleScroll(), {
    passive: true,
    signal: ctx.signal,
  });

  const off = onSettingsChange((settings) => {
    applyViewMode(document.body, {
      viewer: true,
      fitHeight: settings.fitHeight,
      cursorHidden: gestures.cursorHidden(),
      readerMode: settings.readerMode,
      readingDirection: settings.readingDirection,
    });
    ui.elContinuous.style.setProperty("--reader-gap", `${settings.gap}px`);
    syncThumbs();
    updateTitleWidth();
    if (settings.readerMode !== activeMode) {
      activeMode = settings.readerMode;
      if (settings.readerMode === "continuous") {
        hideLoading();
      } else {
        showLoading(navigation.currentPage());
      }
      navigation.setMode(settings.readerMode);
    }
    zoom.updateZoom(null, settings.fitHeight);
  });
  whenAborted(ctx.signal, off);

  const resizeObserver = new ResizeObserver(updateTitleWidth);
  resizeObserver.observe(document.body);
  resizeObserver.observe(ui.elImg);
  whenAborted(ctx.signal, () => resizeObserver.disconnect());

  ui.elFirst.addEventListener("click", () => goEnd("first"), { signal: ctx.signal });
  ui.elPrev.addEventListener("click", () => go("prev"), { signal: ctx.signal });
  ui.elNext.addEventListener("click", () => go("next"), { signal: ctx.signal });
  ui.elLast.addEventListener("click", () => goEnd("last"), { signal: ctx.signal });
  ui.elForum.addEventListener(
    "click",
    (event) => {
      // Native copies the forum URL instead of opening it.
      if (ui.elForum.href === "") {
        return;
      }
      event.preventDefault();
      void copyText(ui.elForum.href).then((copied) =>
        showToast(copied ? "Forum link copied" : "Could not copy the forum link"),
      );
    },
    { signal: ctx.signal },
  );

  const returnToGallery = (): void => {
    const current = hud.page() ?? pageData;
    const galleryHref = current.galleryHref;
    // Anchor the gallery on the page being left, so leaving deep in a gallery lands on the
    // thumbnails around that page instead of where the reader happened to be opened from.
    if (galleryHref !== null) {
      setGalleryAnchor(galleryHref, { kind: "reader-exit", pageNum: current.pageNum });
    }
    if (ctx.fromGallery) {
      // The gallery entry carries the scroll position from before the reader opened, including
      // the infinite-scroll session. Pop it instead of opening the site's paged thumbnail URL;
      // the anchor above still lands the mount on the left page's block when that is elsewhere.
      history.back();
      return;
    }
    if (galleryHref !== null) {
      ctx.navigate(galleryHref);
    }
  };

  ui.elGallery.addEventListener(
    "click",
    (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      returnToGallery();
    },
    { signal: ctx.signal },
  );

  // The one gallery fetch behind both the jump and the mount warm below: background priority
  // through the loader, so a jump joins a warm already in flight instead of opening the page
  // twice, and the session cache in page-jump keeps later jumps to fetched pages free.
  const fetchGallery = async (url: string) => {
    const response = await loadDocument(url, {
      priority: "background",
      signal: ctx.signal,
    });
    const gallery = parseGalleryPage(response.doc, response.url);
    assertGalleryPage(gallery);
    return gallery;
  };

  // Page jump: the counter button and the jump key open the same Go-to-page panel.
  const pageJump = bindPageJump(ui.elCounter, {
    signal: ctx.signal,
    galleryHref: () => hud.page()?.galleryHref ?? pageData.galleryHref,
    total: () => (hud.page() ?? pageData).totalPages,
    currentPage: () => hud.page()?.pageNum ?? pageData.pageNum,
    fetchGallery,
    navigate: (href) => {
      // Syncs with the old page number, so a cross-page jump paints the previous thumb page; the remount/render sync corrects it.
      thumbRailRef.sync(hud.page()?.pageNum ?? pageData.pageNum);
      ctx.navigate(href);
    },
    mount: () => ui.elReader,
  });
  ui.elCounter.addEventListener("click", () => pageJump.toggle(), { signal: ctx.signal });

  // Thumbnail bar above the page counter, off until asked for. Its tiles are the thumb page
  // holding the current page, fetched at background priority into the page-jump cache, and each
  // nearby page's tile carries the prefetcher's image state.
  // A page number whose thumbnails the arrows asked for; a page turn returns to the current one.
  let browsing: { target: number; from: number } | null = null;
  const thumbRail = createThumbRail(ui.elThumbs, {
    signal: ctx.signal,
    navigate: (href) => ctx.navigate(href),
    browse: (target) => {
      const galleryHref = hud.page()?.galleryHref ?? pageData.galleryHref;
      if (galleryHref === null) {
        return;
      }
      void resolvePageHref(galleryHref, target, fetchGallery).then(
        () => {
          if (!ctx.signal.aborted && getSettings().thumbRail) {
            const from = hud.page()?.pageNum ?? pageData.pageNum;
            browsing = { target, from };
            paintThumbs(from);
          }
        },
        () => showToast("Could not load those thumbnails"),
      );
    },
  });
  const paintThumbs = (pageNum: number): void => {
    const galleryHref = hud.page()?.galleryHref ?? pageData.galleryHref;
    if (browsing !== null && browsing.from !== pageNum) {
      browsing = null;
    }
    thumbRail.update(
      galleryHref === null ? [] : loadedThumbs(galleryHref, browsing?.target ?? pageNum),
      pageNum,
      (hud.page() ?? pageData).totalPages,
    );
  };
  // With the bar hidden the counter carries the prefetch state instead of its tiles.
  let marks = new Map<number, ThumbMark>();
  const paintAhead = (pageNum: number): void => {
    const ahead = [...marks].filter(([page]) => page > pageNum).map(([, mark]) => mark);
    const ready = ahead.filter((mark) => mark === "ready").length;
    let text = ready > 0 ? `${ready} ready` : "";
    if (ahead.includes("failed")) {
      text = "next failed";
    } else if (ready === 0 && ahead.includes("loading")) {
      text = "loading next";
    }
    if (text === "" || getSettings().thumbRail) {
      delete ui.elCounter.dataset.ahead;
    } else {
      ui.elCounter.dataset.ahead = text;
    }
  };
  thumbRailRef.sync = (pageNum: number): void => {
    paintAhead(pageNum);
    const shown = getSettings().thumbRail;
    ui.elThumbsButton.setAttribute("aria-pressed", String(shown));
    if (!shown) {
      thumbRail.stop();
      return;
    }
    paintThumbs(pageNum);
    const galleryHref = hud.page()?.galleryHref ?? pageData.galleryHref;
    if (
      galleryHref === null ||
      loadedThumbs(galleryHref, pageNum).some((thumb) => thumb.label === pageNum)
    ) {
      return;
    }
    // Fire-and-forget, so it never blocks first paint or navigation; a failure leaves the bar as
    // it was, and a torn-down view never paints.
    void resolvePageHref(galleryHref, pageNum, fetchGallery).then(
      () => {
        if (!ctx.signal.aborted && getSettings().thumbRail) {
          paintThumbs(hud.page()?.pageNum ?? pageData.pageNum);
        }
      },
      () => undefined,
    );
  };
  syncThumbs = (): void => {
    thumbRailRef.sync(hud.page()?.pageNum ?? pageData.pageNum);
  };
  syncThumbs();

  const stopMarks = prefetcher.subscribe((slots) => {
    const current = hud.page()?.pageNum ?? pageData.pageNum;
    marks = new Map();
    for (const slot of slots) {
      if (slot.image !== "current") {
        marks.set(slot.page?.pageNum ?? current + slot.offset, slot.image);
      }
    }
    thumbRail.mark(marks);
    paintAhead(current);
  });
  whenAborted(ctx.signal, stopMarks);

  const toggleThumbs = (): void => {
    updateSetting("thumbRail", !getSettings().thumbRail);
  };
  ui.elThumbsButton.addEventListener("click", toggleThumbs, { signal: ctx.signal });

  ui.elErrorRetry.addEventListener("click", retryPage, { signal: ctx.signal });

  ui.elHelpButton.addEventListener(
    "click",
    () => {
      // Toggle: open exactly when the panel is currently hidden.
      setHelp(ui.elHelp.hasAttribute("hidden"));
    },
    { signal: ctx.signal },
  );

  const layoutMenu = bindLayoutMenu(ui.elLayoutButton, ui.elLayoutMenu, ctx.signal);

  installViewerKeys({
    signal: ctx.signal,
    zoom,
    continuous: () => navigation.continuous,
    showCursor: (zone) => gestures.showCursor(zone),
    dismissPanel: () => {
      const helpOpen = !ui.elHelp.hasAttribute("hidden");
      if (helpOpen) {
        setHelp(false);
      }
      return layoutMenu.close() || helpOpen;
    },
    cycleLayout: () => layoutMenu.cycle(),
    helpOpen: () => !ui.elHelp.hasAttribute("hidden"),
    setHelp,
    returnToGallery,
    togglePageJump: () => pageJump.toggle(),
    toggleThumbs,
    reloadImage,
    go,
    goEnd,
  });

  whenAborted(ctx.signal, () => {
    hud.flushPending();
    prefetcher.cancel();
    thumbRail.stop();
    hideLoading();
    resizeObserver.disconnect();
    releaseVisibleImages(ui.elReader, navigation.currentPage().pageNum);
    navigation.stop();
  });

  warmCurrent(pageData);
}
