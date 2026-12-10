/**
 * The continuous reader adapter: a scrolling column of pages with geometry-cached position
 * tracking, plus the nearby-scan and aspect helpers it measures with.
 */

import { adoptImage, releaseElementImage, releaseVisibleImages } from "./fetch/images";
import type { PageImageSlot } from "./page-image";
import type { ReaderDirection } from "./reader-mode";
import type { ModeAdapter, ReaderHudState } from "./reader-navigation";
import type { ReaderAdapterDeps, ReaderSurface } from "./reader-navigation-adapters";
import { makeSurface, pageOrThrow } from "./reader-navigation-adapters";
import type { PageData } from "./types";
import { buttonEl, el } from "./ui/dom";
import type { InfiniteScrollHandle } from "./ui/infinite-scroll";
import { infiniteScroll } from "./ui/infinite-scroll";
import { displayTitlePrimary } from "./ui/title";

/** `1,234 KB :: 800 x 1200` — width x height, in CSS pixels, at the end of the info bar. */

/** Pages measured around the current index while the cached geometry is stale. */
const GEOMETRY_SCAN = 3;

/** One page node and its document-space position; only tops and heights are needed. */
interface PageGeometry {
  readonly top: number;
  readonly height: number;
}

interface PageNode {
  readonly node: HTMLElement;
}

/** One rendered page and the slot that drives its image. */
interface StackPage {
  readonly node: HTMLElement;
  readonly view: PageImageSlot<HTMLImageElement>;
}

/** A nearby scan that can be reused until layout or the scroll position changes again. */
interface NearbyScan {
  readonly revision: number;
  readonly scroll: number;
  readonly viewport: number;
  readonly count: number;
  /** The page the scan chose; the current index is the cache key. */
  readonly index: number;
}

function pageAspect(data: PageData): number | null {
  const dimensions = data.fileInfo.dimensions;
  return dimensions === null ? null : dimensions.height / dimensions.width;
}

function nearestGeometryIndex(geometry: readonly PageGeometry[], point: number): number {
  // Last page whose top is at or above `point`; nearest-centre refinement only needs its
  // neighbours even when a page is much taller than the viewport.
  let low = 0;
  let high = geometry.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const entry = geometry[middle];
    if (entry !== undefined && entry.top <= point) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const pivot = low > 0 ? low - 1 : 0;
  return nearestInRange(
    geometry,
    point,
    Math.max(0, pivot - GEOMETRY_SCAN),
    Math.min(geometry.length - 1, pivot + GEOMETRY_SCAN),
  );
}

function nearestInRange(
  geometry: readonly PageGeometry[],
  point: number,
  from: number,
  to: number,
): number {
  let best = from;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let position = from; position <= to; position += 1) {
    const entry = geometry[position];
    if (entry === undefined) {
      continue;
    }
    const distance = Math.abs(entry.top + entry.height / 2 - point);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = position;
    }
  }
  return best;
}

/**
 * Read only the pages around the current index.
 *
 * Returns null when the viewport centre left their combined vertical span, which is the signal to
 * measure every page once instead of trusting a stale cache.
 */
function nearestNearbyIndex(
  pages: readonly PageNode[],
  current: number,
  viewportCenter: number,
): number | null {
  const from = Math.max(0, current - GEOMETRY_SCAN);
  const to = Math.min(pages.length - 1, current + GEOMETRY_SCAN);
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (let position = from; position <= to; position += 1) {
    const entry = pages[position];
    if (entry === undefined) {
      continue;
    }
    const rect = entry.node.getBoundingClientRect();
    const distance = Math.abs(rect.top + rect.height / 2 - viewportCenter);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = position;
    }
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.top + rect.height);
  }
  return best >= 0 && viewportCenter >= top && viewportCenter <= bottom ? best : null;
}

function measureGeometry(pages: readonly PageNode[]): PageGeometry[] {
  const scroll = window.scrollY;
  return pages.map((entry) => {
    const rect = entry.node.getBoundingClientRect();
    return { top: rect.top + scroll, height: rect.height };
  });
}

function sameHud(previous: ReaderHudState, next: ReaderHudState): boolean {
  return (
    previous.page === next.page &&
    previous.first === next.first &&
    previous.prev === next.prev &&
    previous.next === next.next &&
    previous.last === next.last
  );
}

export function createContinuousAdapter(deps: ReaderAdapterDeps): ModeAdapter {
  const { options, slotFactory } = deps;
  let base: PageData | null = null;
  let pages: StackPage[] = [];
  let scroll: InfiniteScrollHandle | null = null;
  let index = 0;
  let generation = 0;
  let aspect = 1.4;
  let frame: number | undefined;
  let surface: ReaderSurface | null = null;
  /** Document-space page tops/heights; null until a full measure is due. */
  let geometry: PageGeometry[] | null = null;
  /** Reused nearby scan, so an unchanged frame does not reread the same rects. */
  let nearbyScan: NearbyScan | null = null;
  /** Bumped whenever a page joins, loads, fails or the window resizes. */
  let layoutRevision = 0;
  /** The first give-up announces itself; a stack of failures must not toast once per page. */
  let announcedFailure = false;
  let hudState: ReaderHudState | null = null;

  const invalidateGeometry = (): void => {
    geometry = null;
    nearbyScan = null;
    layoutRevision += 1;
  };

  const onResize = (): void => {
    invalidateGeometry();
  };
  window.addEventListener("resize", onResize, { passive: true });

  const renderPage = (
    data: PageData,
  ): {
    node: HTMLElement;
    view: PageImageSlot<HTMLImageElement>;
  } => {
    const node = el("div", { class: "reader-page" });
    const img = adoptImage(
      el("img", {
        class: "reader-page-img",
        alt: `${displayTitlePrimary(data.galleryTitle)} — page ${data.counterText}`,
        loading: "lazy",
        decoding: "async",
      }),
      data.imgSrc ?? "",
      data.pageNum,
    );
    const retry = buttonEl({
      class: "btn btn-small reader-page-retry",
      text: "Retry",
    });
    retry.hidden = true;
    node.append(img, retry);
    node.classList.add("is-loading");
    // Lazy images have no intrinsic height before they load, which makes a fast scroll jump as
    // each page arrives. Reserve this page's declared aspect from the info bar; without one,
    // fall back to the last measured/declared aspect against the viewport.
    const declared = pageAspect(data);
    if (declared !== null) {
      aspect = declared;
      const containerWidth = options.continuousContainer.clientWidth;
      const reserveWidth = containerWidth > 0 ? containerWidth : window.innerWidth;
      node.style.minHeight = `${Math.round(reserveWidth * declared)}px`;
    } else {
      node.style.minHeight = `${Math.round(window.innerWidth * aspect)}px`;
    }

    const loadGeneration = generation;
    const slot = slotFactory.create(img, data, {
      isCurrent: () => generation === loadGeneration,
      onGiveUp: () => {
        node.classList.remove("is-loading");
        node.classList.add("is-failed");
        retry.hidden = false;
        invalidateGeometry();
        if (!announcedFailure) {
          announcedFailure = true;
          options.toast("A page could not be loaded");
        }
      },
      onLoaded: () => {
        node.classList.remove("is-loading");
        node.classList.remove("is-failed");
        retry.hidden = true;
        node.style.removeProperty("min-height");
        if (img.naturalWidth > 0) {
          aspect = img.naturalHeight / img.naturalWidth;
        }
        invalidateGeometry();
      },
    });
    retry.addEventListener(
      "click",
      () => {
        retry.hidden = true;
        node.classList.remove("is-failed");
        invalidateGeometry();
        slot.show();
      },
      { signal: options.signal },
    );
    slot.show();
    return { node, view: slot };
  };

  // Insert-before-sentinel append: the sentinel element exists before the first page joins and
  // before any fetch can append, so every page lands ahead of it in display order.
  const appendPage = (data: PageData): void => {
    const rendered = renderPage(data);
    pages.push({ node: rendered.node, view: rendered.view });
    options.continuousContainer.insertBefore(rendered.node, scroll?.element ?? null);
    invalidateGeometry();
  };

  const hud = (): void => {
    if (base === null) {
      return;
    }
    const visible = pages[index]?.view.page ?? base;
    const state = scroll?.state();
    const next: ReaderHudState = {
      page: visible,
      first: base.firstHref !== null,
      prev: index > 0,
      next: !((state === undefined || state.done) && index >= pages.length - 1),
      last: base.lastHref !== null,
    };
    if (hudState !== null && sameHud(hudState, next)) {
      return;
    }
    hudState = next;
    options.onHud(next);
  };

  const setSurface = (
    entry: { node: HTMLElement; view: PageImageSlot<HTMLImageElement> } | undefined,
  ): void => {
    surface = entry === undefined ? null : makeSurface(entry.view.img, entry.view, [entry.view]);
    options.onSurfaceChange();
  };

  const scrollTo = (next: number): void => {
    const entry = pages[next];
    if (entry === undefined) {
      return;
    }
    entry.node.scrollIntoView({ block: "start" });
    index = next;
    setSurface(entry);
    hud();
    // A page scrolled into a zoomed stack needs its original too, not only the one that zoomed.
    surface?.upgrade(options.zoomLevel());
  };

  const teardown = (): void => {
    generation += 1;
    scroll?.stop();
    scroll = null;
    pages = [];
    index = 0;
    surface = null;
    geometry = null;
    nearbyScan = null;
    hudState = null;
    options.continuousContainer.replaceChildren();
  };

  const show = (data: PageData): void => {
    base = data;
    options.spreadWrap.hidden = true;
    options.continuousContainer.hidden = false;
    // The hidden single/spread images must not keep fetching the page the stack owns; their
    // decoded elements move to the cache so the stack's first page can adopt them.
    releaseElementImage(options.mainImage, data.pageNum);
    releaseElementImage(options.spreadImage);
    options.spreadImage.hidden = true;
    teardown();
    scroll = infiniteScroll<PageData>({
      next: data.nextHref,
      key: (page) => page.viewerUrl,
      initialKeys: [data.viewerUrl],
      load: (url, signal) =>
        deps.viewerPage(url, { priority: "facing", signal }).then((page) => ({
          items: [page],
          next: page.nextHref,
        })),
      noun: "pages",
      rootMargin: "150% 0px",
      signal: options.signal,
      onChange: hud,
      registerAdvance: options.registerPageAdvance,
      append: (items) => {
        for (const item of items) {
          appendPage(item);
        }
      },
    });
    scroll.element.classList.add("continuous-status", "reader-sentinel");
    options.continuousContainer.replaceChildren(scroll.element);
    appendPage(data);
    index = 0;
    setSurface(pages[0]);
    hud();
  };

  const sync = (): void => {
    if (pages.length === 0) {
      return;
    }
    const viewportCenter = window.innerHeight / 2;
    const scrollPos = window.scrollY;
    const documentCenter = scrollPos + viewportCenter;
    let best: number;

    if (geometry !== null && geometry.length === pages.length) {
      best = nearestGeometryIndex(geometry, documentCenter);
    } else if (
      nearbyScan !== null &&
      nearbyScan.revision === layoutRevision &&
      nearbyScan.scroll === scrollPos &&
      nearbyScan.viewport === window.innerHeight &&
      nearbyScan.count === pages.length &&
      nearbyScan.index === index
    ) {
      // An image load, a resize or an append invalidated the geometry, but nothing moved since
      // the last nearby scan. Reuse it rather than reading or measuring again.
      best = nearbyScan.index;
    } else {
      const nearby = nearestNearbyIndex(pages, index, viewportCenter);
      if (nearby !== null) {
        best = nearby;
        nearbyScan = {
          revision: layoutRevision,
          scroll: scrollPos,
          viewport: window.innerHeight,
          count: pages.length,
          index: nearby,
        };
      } else {
        // The centre left the neighbourhood: pay for one full measure, then binary search.
        geometry = measureGeometry(pages);
        nearbyScan = null;
        best = nearestGeometryIndex(geometry, documentCenter);
      }
    }

    const previous = index;
    index = best;
    if (best !== previous) {
      setSurface(pages[best]);
    }
    // The HUD memo makes this a no-op unless the page or its flags actually changed.
    hud();
    if (best !== previous) {
      surface?.upgrade(options.zoomLevel());
    }
  };

  const go = (direction: ReaderDirection): void => {
    const active = scroll;
    if (active === null) {
      return;
    }
    if (direction === "prev") {
      if (index <= 0) {
        options.toast("First page");
        return;
      }
      scrollTo(index - 1);
      return;
    }

    void (async () => {
      if (index >= pages.length - 1) {
        const state = active.state();
        if (state.loading) {
          return;
        }
        if (!state.done) {
          const appended = state.failed ? await active.retry() : await active.loadNext();
          if (active !== scroll || options.signal.aborted) {
            return;
          }
          if (!appended) {
            const after = active.state();
            if (after.failed) {
              options.toast("Could not load the next page");
            } else if (after.done) {
              options.toast("Last page");
            }
            hud();
            return;
          }
        }
      }

      if (index >= pages.length - 1) {
        options.toast("Last page");
        return;
      }
      scrollTo(index + 1);
    })();
  };

  return {
    show,
    go,
    goEnd: (end) => deps.navigateEnd(base, end),
    reload: () => surface?.reload() ?? false,
    upgrade: (level) => surface?.upgrade(level),
    surface: () => {
      if (surface === null) {
        throw new Error("reader surface is not mounted");
      }
      return surface;
    },
    page: () => pageOrThrow(pages[index]?.view.page ?? base),
    handleScroll: () => {
      if (frame !== undefined) {
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        sync();
      });
    },
    retryMain: () => undefined,
    stop: () => {
      window.removeEventListener("resize", onResize);
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame);
        frame = undefined;
      }
      releaseVisibleImages(options.continuousContainer, base?.pageNum);
      teardown();
    },
  };
}
