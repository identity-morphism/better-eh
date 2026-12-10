import { log, warn } from "../log";
import { getSettings, onSettingsChange } from "../settings";
import { createImageCache } from "./image-cache";

let preloadContainer: HTMLDivElement | null = null;

function ensurePreloadContainer(): HTMLDivElement {
  if (preloadContainer) {
    return preloadContainer;
  }
  const container = document.createElement("div");
  container.style.position = "absolute";
  container.style.width = "1px";
  container.style.height = "1px";
  container.style.overflow = "hidden";
  container.style.opacity = "0";
  container.style.pointerEvents = "none";
  preloadContainer = container;
  document.body.append(preloadContainer);
  return preloadContainer;
}

/**
 * Warm images kept in the DOM. Eviction is by distance from the reader's current page, so the pages
 * on either side survive while a page warmed far ahead (or long left behind) goes first.
 */
const imgCache = createImageCache<HTMLImageElement>({
  limit: getSettings().imgCacheLimit,
  onEvict: (img, src) => {
    img.remove();
    log("evicted preload", src);
  },
});

// A smaller cache limit evicts the farthest pages immediately; a larger one applies to later
// inserts while leaving the current window untouched.
onSettingsChange((settings) => {
  imgCache.setLimit(settings.imgCacheLimit);
});

/** Re-centre cache eviction on the page the reader now shows. */
export function setImagePage(pageNum: number): void {
  imgCache.setCurrentPage(pageNum);
}

/**
 * Page number recorded for an element, so a surface teardown can restore its cache distance. A side
 * table, not an expando property on the element.
 */
const pageTags = new WeakMap<HTMLImageElement, number>();

function tagPage(img: HTMLImageElement, pageNum: number | undefined): void {
  if (pageNum !== undefined && Number.isFinite(pageNum)) {
    pageTags.set(img, pageNum);
  }
}

function taggedPage(img: HTMLImageElement): number | undefined {
  return pageTags.get(img);
}

/** Evict a hidden preload that failed, so it can never satisfy a later preload or adoption. */
function attachErrorEviction(img: HTMLImageElement, src: string): void {
  img.onerror = () => {
    imgCache.delete(src);
    img.remove();
    warn("preload error", src);
  };
}

/**
 * Hand a preloaded image to the reader.
 *
 * Moving the element itself into the visible document keeps its decoded frame, so a page turn
 * paints the prefetched page immediately. Assigning the same source to the shell's empty image
 * would make the browser decode a second element, which shows the black canvas until it paints.
 */
export function takeImage(src: string): HTMLImageElement | null {
  const cached = imgCache.get(src);
  if (cached === undefined) {
    return null;
  }
  imgCache.delete(src);
  // The visible slot installs its own handlers; clear the preload ones so a stale eviction
  // handler cannot fire for an image the reader now shows (and may later release fresh).
  cached.onload = null;
  cached.onerror = null;
  return cached;
}

/** Put a preloaded image where `shell` is, carrying over the attributes the layout keys on. */
export function adoptImage(
  shell: HTMLImageElement,
  src: string,
  pageNum?: number,
): HTMLImageElement {
  const cached = takeImage(src);
  if (cached === null) {
    tagPage(shell, pageNum);
    return shell;
  }
  tagPage(cached, pageNum);
  cached.id = shell.id;
  cached.className = shell.className;
  cached.alt = shell.alt;
  cached.setAttribute("fetchpriority", "high");
  if (shell.parentNode !== null) {
    shell.replaceWith(cached);
  }
  return cached;
}

/** True when `src` is decoded and ready in the in-memory cache; touching it keeps it warm. */
export function isImageReady(src: string): boolean {
  const img = imgCache.get(src);
  return img !== undefined && img.complete && img.naturalWidth > 0;
}

/** True when `src` is already cached, in flight or decoded, so it costs no new request. */
export function isImageCached(src: string): boolean {
  return imgCache.peek(src) !== undefined;
}

/**
 * Return the page image the reader is showing to the hidden preload cache.
 *
 * The reader remounts for every page turn, so the image just displayed would otherwise leave the
 * cache and be fetched again when the reader steps back. Moving the element keeps both directions
 * instant; an element still loading is kept too, with its request alive.
 */
export function releaseImage(img: HTMLImageElement, src: string, pageNum?: number): boolean {
  if (img.getAttribute("src") !== src) {
    return false;
  }
  // A complete image with no pixels is broken; an incomplete one is still loading and useful.
  if (img.complete && img.naturalWidth === 0) {
    return false;
  }
  img.onload = null;
  attachErrorEviction(img, src);
  const page = pageNum ?? taggedPage(img) ?? imgCache.pageOf(src) ?? undefined;
  tagPage(img, page);
  img.removeAttribute("style");
  img.removeAttribute("id");
  img.className = "";
  img.alt = "";
  img.setAttribute("fetchpriority", "low");
  ensurePreloadContainer().append(img);
  imgCache.set(src, img, page ?? null);
  return true;
}

/** Release one visible reader image; a failed release clears its source as teardown expects. */
export function releaseElementImage(img: HTMLImageElement, fallbackPage?: number): void {
  const src = img.getAttribute("src");
  if (src === null || src === "") {
    return;
  }
  if (!releaseImage(img, src, taggedPage(img) ?? fallbackPage)) {
    img.removeAttribute("src");
  }
}

/** Release every page image inside a reader surface before its container is cleared. */
export function releaseVisibleImages(root: ParentNode, fallbackPage?: number): void {
  for (const img of root.querySelectorAll<HTMLImageElement>(
    "img#main-img, img#spread-img, img.reader-page-img",
  )) {
    releaseElementImage(img, fallbackPage);
  }
}

/** Drop the whole image cache, used when the reader session ends. */
export function resetImages(): void {
  imgCache.clear();
}

/** Start loading an image into the hidden preload container, or return the cached one. */
export function preloadImage(src: string, pageNum?: number | null): HTMLImageElement {
  const cached = imgCache.get(src);
  if (cached) {
    return cached;
  }

  const container = ensurePreloadContainer();
  const img = document.createElement("img");
  // A speculative page must never compete with the image the reader is looking at.
  img.setAttribute("fetchpriority", "low");
  img.decoding = "async";
  img.onload = () => {
    void img.decode().then(
      () => log("preload + decode done", src),
      (error) => warn("preload decode failed", src, error),
    );
  };
  attachErrorEviction(img, src);
  img.src = src;
  container.append(img);
  imgCache.set(src, img, pageNum ?? null);
  log("preloading", src);
  return img;
}
