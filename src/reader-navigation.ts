import type { PageImageSlotFactory } from "./page-image";
import { createPageImageSlotFactory } from "./page-image";
import { createContinuousAdapter } from "./reader-continuous";
import type { PageIntent, ReaderDirection } from "./reader-mode";
import { clickIntent as modeClickIntent, swipeIntent as modeSwipeIntent } from "./reader-mode";
import type { ReaderAdapterDeps, ReaderSurface } from "./reader-navigation-adapters";
import { createSingleAdapter, createSpreadAdapter } from "./reader-navigation-adapters";
import { getSettings } from "./settings";
import type { ReaderMode, ReadingDirection } from "./settings-schema";
import type { RetryWithNlOptions, ViewerPageOptions } from "./transport/loader";
import { loader } from "./transport/loader";
import type { PageData } from "./types";

export type { ReaderSurface } from "./reader-navigation-adapters";

export type { ReaderDirection } from "./reader-mode";
export type ReaderEnd = "first" | "last";

/** What the HUD controls should show for the adapter's current position. */
export interface ReaderHudState {
  readonly page: PageData;
  readonly first: boolean;
  readonly prev: boolean;
  readonly next: boolean;
  readonly last: boolean;
}

export interface ReaderNavigationOptions {
  signal: AbortSignal;
  /** Movement within the reader uses replace-navigation. */
  navigate: (url: string, options?: { replace?: boolean }) => void;
  toast: (text: string) => void;
  mainImage: HTMLImageElement;
  spreadImage: HTMLImageElement;
  /** The single/spread wrapper; hidden while the stack owns the layout. */
  spreadWrap: HTMLElement;
  continuousContainer: HTMLElement;
  /** Report the visible page and which HUD controls have targets. */
  onHud: (state: ReaderHudState) => void;
  /** The zoom surface changed (layout switch, spread companion, continuous scroll). */
  onSurfaceChange: () => void;
  /** A main/spread image loaded; the view hides its error panel and logs. */
  onImageLoaded: (page: PageData) => void;
  /** A main/spread image exhausted its retry ladder. */
  onImageError: (page: PageData) => void;
  /** Current zoom level, for images that just became visible. */
  zoomLevel: () => number;
  /** Viewer-page loader; defaults to the shared loader singleton. */
  viewerPage?: (url: string, options?: ViewerPageOptions) => Promise<PageData>;
  /** No-limit retry loader; defaults to the shared loader singleton. */
  retryWithNl?: (page: PageData, options?: RetryWithNlOptions) => Promise<PageData | null>;
  /** Register continuous mode's page fetch so a history restore can pull pages one at a time. */
  registerPageAdvance?: (next: () => Promise<boolean>) => () => void;
}

export interface ReaderNavigation {
  /** Lay out `page` in the active adapter and load what that adapter needs. */
  show: (page: PageData) => void;
  /** Switch to another reader mode, re-showing the last page. */
  setMode: (mode: ReaderMode) => void;
  go: (direction: ReaderDirection) => void;
  goEnd: (end: ReaderEnd) => void;
  reload: () => boolean;
  upgrade: (level: number) => void;
  surface: () => ReaderSurface;
  currentPage: () => PageData;
  /** Continuous scroll bookkeeping; a no-op in the other modes. */
  handleScroll: () => void;
  /** Re-show the main image after its retry produced no new page. */
  retryMain: () => void;
  clickIntent: (ratio: number, direction: ReadingDirection) => PageIntent;
  swipeIntent: (
    dx: number,
    minDistance: number,
    direction: ReadingDirection,
  ) => ReaderDirection | null;
  /** True when the vertical stack owns the layout. */
  readonly continuous: boolean;
  stop: () => void;
}

export interface ModeAdapter {
  show: (page: PageData) => void;
  go: (direction: ReaderDirection) => void;
  goEnd: (end: ReaderEnd) => void;
  reload: () => boolean;
  upgrade: (level: number) => void;
  surface: () => ReaderSurface;
  page: () => PageData;
  handleScroll: () => void;
  retryMain: () => void;
  stop: () => void;
}

/**
 * The reader's movement seam: one adapter per mode, chosen when the mode is mounted, with HUD,
 * click, swipe, keyboard and layout sync all asking this module instead of re-reading the setting.
 */
export function createReaderNavigation(options: ReaderNavigationOptions): ReaderNavigation {
  const viewerPage =
    options.viewerPage ?? ((url: string, opts?: ViewerPageOptions) => loader.viewerPage(url, opts));
  const retryWithNl =
    options.retryWithNl ??
    ((page: PageData, opts?: RetryWithNlOptions) => loader.retryWithNl(page, opts));
  const slotFactory: PageImageSlotFactory = createPageImageSlotFactory({
    retry: (page) => retryWithNl(page, { signal: options.signal }),
    maxRetries: () => getSettings().maxNlRetry,
    signal: options.signal,
  });

  let mode: ReaderMode = getSettings().readerMode;
  let lastPage: PageData | null = null;
  let adapter: ModeAdapter;

  const reportHud = (
    page: PageData,
    source: PageData,
    next: boolean,
    prev = source.prevHref !== null,
  ): void => {
    options.onHud({
      page,
      first: source.firstHref !== null,
      prev,
      next,
      last: source.lastHref !== null,
    });
  };

  const navigateEnd = (base: PageData | null, end: ReaderEnd): void => {
    if (base === null) {
      return;
    }
    const target = end === "first" ? base.firstHref : base.lastHref;
    if (target !== null) {
      options.navigate(target, { replace: true });
      return;
    }
    options.toast(end === "first" ? "First page" : "Last page");
  };

  const adapterDeps: ReaderAdapterDeps = {
    options,
    slotFactory,
    viewerPage,
    retryWithNl,
    mode: () => mode,
    reportHud,
    navigateEnd,
  };

  const makeAdapter = (next: ReaderMode): ModeAdapter =>
    next === "continuous"
      ? createContinuousAdapter(adapterDeps)
      : next === "spread"
        ? createSpreadAdapter(adapterDeps)
        : createSingleAdapter(adapterDeps);

  adapter = makeAdapter(mode);

  return {
    show(page) {
      lastPage = page;
      adapter.show(page);
    },
    setMode(next) {
      if (next === mode) {
        return;
      }
      // Anchor on the page actually on screen, not the page the old adapter was mounted with:
      // the continuous stack scrolls between pages without a `show`, so the mount page can be
      // far behind the reader. An unmounted adapter throws; the mount page is then the anchor.
      let anchor: PageData | null;
      try {
        anchor = adapter.page();
      } catch {
        anchor = lastPage;
      }
      adapter.stop();
      mode = next;
      adapter = makeAdapter(next);
      lastPage = anchor;
      if (anchor !== null) {
        adapter.show(anchor);
      }
    },
    go: (direction) => adapter.go(direction),
    goEnd: (end) => adapter.goEnd(end),
    reload: () => adapter.reload(),
    upgrade: (level) => adapter.upgrade(level),
    surface: () => adapter.surface(),
    currentPage: () => adapter.page(),
    handleScroll: () => adapter.handleScroll(),
    retryMain: () => adapter.retryMain(),
    clickIntent: (ratio, direction) => modeClickIntent(ratio, mode, direction),
    swipeIntent: (dx, minDistance, direction) => modeSwipeIntent(dx, minDistance, mode, direction),
    get continuous() {
      return mode === "continuous";
    },
    stop: () => adapter.stop(),
  };
}
