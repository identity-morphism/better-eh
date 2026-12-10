/**
 * The three reader layout adapters: single page, two-page spread, and the continuous stack.
 *
 * Extracted from the navigation seam so each layout owns its surface, slot and scroll state; the
 * seam in `reader-navigation` keeps mode switching, HUD reporting and intent mapping.
 */

import { adoptImage, releaseElementImage } from "./fetch/images";
import { warn } from "./log";
import type { PageImageSlot, PageImageSlotFactory } from "./page-image";
import type {
  ModeAdapter,
  ReaderDirection,
  ReaderEnd,
  ReaderNavigationOptions,
} from "./reader-navigation";
import type { ReaderMode } from "./settings-schema";
import type { RetryWithNlOptions, ViewerPageOptions } from "./transport/loader";
import type { PageData } from "./types";
import { displayTitlePrimary } from "./ui/title";

/** What every adapter needs from the seam: options, slots, the live mode, and HUD/end reporting. */
export interface ReaderAdapterDeps {
  options: ReaderNavigationOptions;
  slotFactory: PageImageSlotFactory;
  viewerPage(url: string, options?: ViewerPageOptions): Promise<PageData>;
  retryWithNl(page: PageData, options?: RetryWithNlOptions): Promise<PageData | null>;
  mode(): ReaderMode;
  reportHud(page: PageData, source: PageData, next: boolean, prev?: boolean): void;
  navigateEnd(base: PageData | null, end: ReaderEnd): void;
}

/** The image (or image pair) the zoom controller scales and the HUD reports. */
export interface ReaderSurface {
  readonly element: HTMLElement;
  readonly page: PageData;
  /** Reload the page `R` acts on; false when there is nothing to reload. */
  reload: () => boolean;
  /** Upgrade every visible image that has outgrown its served copy. */
  upgrade: (level: number) => void;
}

/** The adapter's current page, or the throw every unmounted adapter agrees on. */
export function pageOrThrow(page: PageData | null): PageData {
  if (page === null) {
    throw new Error("reader has no page");
  }
  return page;
}

export function makeSurface(
  element: HTMLElement,
  primary: PageImageSlot<HTMLImageElement>,
  visible: readonly PageImageSlot<HTMLImageElement>[],
): ReaderSurface {
  return {
    element,
    get page() {
      return primary.page;
    },
    reload: () => primary.reload(),
    upgrade(level) {
      for (const slot of visible) {
        slot.upgrade(level);
      }
    },
  };
}

export function createSingleAdapter(deps: ReaderAdapterDeps): ModeAdapter {
  const { options, slotFactory } = deps;
  let base: PageData | null = null;
  let slot: PageImageSlot<HTMLImageElement> | null = null;
  let surface: ReaderSurface | null = null;

  const createMain = (data: PageData): PageImageSlot<HTMLImageElement> =>
    slotFactory.create(options.mainImage, data, {
      isCurrent: () => deps.mode() === "single" && base === data,
      onLoaded: options.onImageLoaded,
      onGiveUp: () => options.onImageError(data),
    });

  const hud = (): void => {
    if (base === null) {
      return;
    }
    deps.reportHud(slot?.page ?? base, base, base.nextHref !== null);
  };

  const show = (data: PageData): void => {
    base = data;
    options.spreadWrap.hidden = false;
    options.continuousContainer.hidden = true;
    slot = createMain(data);
    slot.show();
    surface = makeSurface(options.mainImage, slot, [slot]);
    options.onSurfaceChange();
    hud();
  };

  const go = (direction: ReaderDirection): void => {
    if (base === null) {
      return;
    }
    const target = direction === "prev" ? base.prevHref : base.nextHref;
    if (target !== null) {
      options.navigate(target, { replace: true });
      return;
    }
    options.toast(direction === "prev" ? "First page" : "Last page");
  };

  return {
    show,
    go,
    goEnd: (end) => deps.navigateEnd(base, end),
    reload: () => slot?.reload() ?? false,
    upgrade: (level) => surface?.upgrade(level),
    surface: () => {
      if (surface === null) {
        throw new Error("reader surface is not mounted");
      }
      return surface;
    },
    page: () => pageOrThrow(slot?.page ?? base),
    handleScroll: () => undefined,
    retryMain: () => {
      if (base !== null) {
        show(base);
      }
    },
    stop: () => undefined,
  };
}

export function createSpreadAdapter(deps: ReaderAdapterDeps): ModeAdapter {
  const { options, slotFactory } = deps;
  let base: PageData | null = null;
  let mainSlot: PageImageSlot<HTMLImageElement> | null = null;
  let companionSlot: PageImageSlot<HTMLImageElement> | null = null;
  let companion: PageData | null = null;
  let surface: ReaderSurface | null = null;
  /** Invalidates a facing-page fetch when the mounted pair changes. */
  let pairToken = 0;
  /** Invalidates a movement that was overtaken by a newer movement. */
  let navigationToken = 0;

  const setSingle = (single: boolean): void => {
    options.spreadWrap.classList.toggle("is-single", single);
  };

  const visibleSlots = (): PageImageSlot<HTMLImageElement>[] => {
    if (mainSlot === null) {
      return [];
    }
    return companionSlot !== null && !options.spreadImage.hidden
      ? [mainSlot, companionSlot]
      : [mainSlot];
  };

  const syncSurface = (): void => {
    surface = mainSlot === null ? null : makeSurface(options.spreadWrap, mainSlot, visibleSlots());
    options.onSurfaceChange();
  };

  const hud = (): void => {
    if (base === null || mainSlot === null) {
      return;
    }
    const facingVisible = companion !== null && !options.spreadImage.hidden;
    deps.reportHud(
      mainSlot.page,
      base,
      facingVisible && companion !== null ? companion.nextHref !== null : base.nextHref !== null,
    );
  };

  const createMain = (data: PageData): PageImageSlot<HTMLImageElement> =>
    slotFactory.create(options.mainImage, data, {
      isCurrent: () => deps.mode() === "spread" && base === data,
      onLoaded: options.onImageLoaded,
      onGiveUp: () => options.onImageError(data),
    });

  const clear = (): void => {
    pairToken += 1;
    const image = options.spreadImage;
    if (image.parentElement === options.spreadWrap && image.getAttribute("src") !== null) {
      // Keep the decoded companion and give the next pair a fresh empty element in its place.
      const shell = image.cloneNode(false) as HTMLImageElement;
      shell.removeAttribute("src");
      shell.hidden = true;
      image.replaceWith(shell);
      releaseElementImage(image, companion?.pageNum);
      options.spreadImage = shell;
    } else if (image.parentElement === options.spreadWrap) {
      image.hidden = true;
    }
    companion = null;
    companionSlot = null;
    setSingle(false);
  };

  const show = (data: PageData): void => {
    base = data;
    options.spreadWrap.hidden = false;
    options.continuousContainer.hidden = true;
    clear();
    setSingle(data.nextHref === null);
    mainSlot = createMain(data);
    mainSlot.show();
    syncSurface();
    hud();
    if (data.nextHref === null) {
      return;
    }

    const loadToken = pairToken;
    void deps
      .viewerPage(data.nextHref, {
        priority: "facing",
        signal: options.signal,
      })
      .then((facing) => {
        if (options.signal.aborted || loadToken !== pairToken || base === null) {
          return;
        }
        companion = facing;
        options.spreadImage = adoptImage(options.spreadImage, facing.imgSrc ?? "", facing.pageNum);
        options.spreadImage.hidden = false;
        setSingle(false);
        options.spreadImage.alt = `${displayTitlePrimary(facing.galleryTitle)} — page ${facing.counterText}`;
        companionSlot = slotFactory.create(options.spreadImage, facing, {
          isCurrent: () => deps.mode() === "spread" && companion === facing,
          onGiveUp: () => {
            options.spreadImage.hidden = true;
            setSingle(true);
            syncSurface();
            hud();
          },
        });
        companionSlot.show();
        syncSurface();
        hud();
        // If the pair is already zoomed, the newly visible facing page needs its original too.
        surface?.upgrade(options.zoomLevel());
      })
      .catch((error) => {
        if (options.signal.aborted || loadToken !== pairToken || base === null) {
          return;
        }
        warn("spread companion load failed; showing single page", error);
        clear();
        setSingle(true);
        syncSurface();
        hud();
      });
  };

  const go = (direction: ReaderDirection): void => {
    const from = base;
    if (from === null) {
      return;
    }
    const loadToken = ++navigationToken;
    if (direction === "next") {
      void (async () => {
        let trailing = companion;
        if (trailing === null && from.nextHref !== null) {
          trailing = await deps
            .viewerPage(from.nextHref, {
              priority: "facing",
              signal: options.signal,
            })
            .catch((error) => {
              warn("spread companion fetch failed on next", error);
              return null;
            });
        }
        if (loadToken !== navigationToken || options.signal.aborted) {
          return;
        }
        const target = trailing !== null ? trailing.nextHref : from.nextHref;
        if (target !== null) {
          options.navigate(target, { replace: true });
          return;
        }
        options.toast("Last page");
      })();
      return;
    }

    void (async () => {
      const back =
        from.prevHref !== null
          ? await deps
              .viewerPage(from.prevHref, {
                priority: "facing",
                signal: options.signal,
              })
              .catch((error) => {
                warn("spread back fetch failed on prev", error);
                return null;
              })
          : null;
      if (loadToken !== navigationToken || options.signal.aborted) {
        return;
      }
      // Page 1 has no previous, so stepping back from page 2 means page 1 itself.
      const target = back !== null ? (back.prevHref ?? back.viewerUrl) : from.prevHref;
      if (target !== null && target !== from.viewerUrl) {
        options.navigate(target, { replace: true });
        return;
      }
      options.toast("First page");
    })();
  };

  return {
    show,
    go,
    goEnd: (end) => deps.navigateEnd(base, end),
    reload: () => mainSlot?.reload() ?? false,
    upgrade: (level) => surface?.upgrade(level),
    surface: () => {
      if (surface === null) {
        throw new Error("reader surface is not mounted");
      }
      return surface;
    },
    page: () => pageOrThrow(mainSlot?.page ?? base),
    handleScroll: () => undefined,
    retryMain: () => {
      if (base === null) {
        return;
      }
      mainSlot = createMain(base);
      mainSlot.show();
      syncSurface();
    },
    stop: () => {
      clear();
      surface = null;
      options.spreadWrap.classList.remove("is-single");
    },
  };
}
