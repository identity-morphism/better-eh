/**
 * Reader page jump: "Go to page" from the counter or the jump key.
 *
 * A viewer document carries only the current page's links, so the first jump fetches the gallery
 * document (background priority) and reads its thumbnails. Thumbs are cached per gallery for the
 * reader session — a later jump to a page whose thumbnail page was already fetched costs no
 * request. Galleries paginate their thumbnails, so a jump beyond the fetched range costs one extra
 * fetch of the exact thumbnail page (`?p=<index>`) holding the target page.
 */

import type { GalleryData } from "../types";
import { buttonEl, el, textInput } from "./dom";
import { bindPopover } from "./popover";
import type { PopoverBinding } from "./popover";

/** The slice of a parsed gallery document the jump resolution needs. */
export type GallerySlice = Pick<GalleryData, "thumbs" | "pageCount" | "pageRange" | "nextHref">;

/** Fetch one gallery document (or one of its thumbnail pages) and parse the slice. */
export type FetchGallery = (url: string) => Promise<GallerySlice>;

interface ThumbCache {
  /** Page number to viewer URL, from every thumbnail fetched this session. */
  hrefs: Map<number, string>;
  /** Thumbnails per gallery page, learned from the first fetched document. */
  perPage: number | null;
  /** True when the first document already held every thumbnail (no next page). */
  complete: boolean;
  /** Thumbnail-page indexes already fetched this session. */
  fetchedPages: Set<number>;
}

/** Session thumb caches, keyed by gallery address without its thumbnail-page parameter. */
const caches = new Map<string, ThumbCache>();

/** Forget every cached thumbnail page, as when a reader session ends. */
export function resetPageJumpCache(): void {
  caches.clear();
}

/** The page-jump cache key for a gallery address: its identity URL, thumbnail page stripped. */
function cacheKey(galleryUrl: string): string {
  try {
    const url = new URL(galleryUrl);
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return galleryUrl;
  }
}

/** The gallery address for one thumbnail-page index (`?p=`), as the site's pager builds it. */
function thumbPageUrl(galleryUrl: string, index: number): string {
  try {
    const url = new URL(galleryUrl);
    if (index === 0) {
      url.searchParams.delete("p");
    } else {
      url.searchParams.set("p", String(index));
    }
    return url.href;
  } catch {
    return galleryUrl;
  }
}

function ingest(cache: ThumbCache, slice: GallerySlice, fetchedIndex: number): void {
  for (const thumb of slice.thumbs) {
    if (thumb.label >= 1 && thumb.href !== "") {
      cache.hrefs.set(thumb.label, thumb.href);
    }
  }
  cache.fetchedPages.add(fetchedIndex);
  if (fetchedIndex === 0) {
    // Only the first thumbnail page is guaranteed full, unless it is also the last.
    const ranged =
      slice.pageRange === null ? null : slice.pageRange.end - slice.pageRange.start + 1;
    cache.perPage = ranged !== null && ranged > 0 ? ranged : slice.thumbs.length || null;
    cache.complete = slice.nextHref === null;
  }
}

function cacheFor(galleryUrl: string): ThumbCache {
  const key = cacheKey(galleryUrl);
  let cache = caches.get(key);
  if (cache === undefined) {
    cache = { hrefs: new Map(), perPage: null, complete: false, fetchedPages: new Set() };
    caches.set(key, cache);
  }
  return cache;
}

/**
 * Resolve a 1-based page number to its viewer URL, fetching only thumbnail pages not yet seen.
 *
 * Returns null when the gallery's thumbnails do not contain the page (out of range, or a listing
 * the parser could not read). Fetch failures reject so the caller can say so and retry.
 */
export async function resolvePageHref(
  galleryUrl: string,
  pageNum: number,
  fetchGallery: FetchGallery,
): Promise<string | null> {
  const cache = cacheFor(galleryUrl);
  const cached = cache.hrefs.get(pageNum);
  if (cached !== undefined) {
    return cached;
  }
  if (!cache.complete && cache.fetchedPages.size === 0) {
    ingest(cache, await fetchGallery(thumbPageUrl(galleryUrl, 0)), 0);
  }
  const fetched = cache.hrefs.get(pageNum);
  if (fetched !== undefined || cache.complete) {
    return fetched ?? null;
  }
  if (cache.perPage === null || cache.perPage <= 0) {
    return cache.hrefs.get(pageNum) ?? null;
  }
  const index = Math.floor((pageNum - 1) / cache.perPage);
  if (index === 0 || cache.fetchedPages.has(index)) {
    return cache.hrefs.get(pageNum) ?? null;
  }
  ingest(cache, await fetchGallery(thumbPageUrl(galleryUrl, index)), index);
  return cache.hrefs.get(pageNum) ?? null;
}

/** Parse a page-jump field: a whole page number, or null for anything else. */
export function parsePageInput(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/u.test(trimmed)) {
    return null;
  }
  const value = Number.parseInt(trimmed, 10);
  return Number.isFinite(value) ? value : null;
}

/** What the jump control reads from the reader, refreshed on every open. */
export interface PageJumpDeps {
  /** View lifetime; aborting it closes the panel and cancels an in-flight fetch. */
  signal: AbortSignal;
  /** The gallery address whose thumbnails resolve page numbers. */
  galleryHref: () => string;
  /** Total pages in the gallery, when the current counter carries one. */
  total: () => number | null;
  /** The page currently shown, used to prefill the field. */
  currentPage: () => number;
  /** Fetch and parse one gallery document or thumbnail page. */
  fetchGallery: FetchGallery;
  /** Navigate to the resolved viewer URL. */
  navigate: (href: string) => void;
}

/**
 * The Go-to-page popover, anchored to the reader counter.
 *
 * Every open rebuilds the form from the reader's current page and total. Submitting resolves the
 * page through the session thumb cache; invalid numbers and fetch failures keep the panel open with
 * the reason named, instead of navigating anywhere guessed.
 */
export function bindPageJump(anchor: HTMLElement, deps: PageJumpDeps): PopoverBinding {
  return bindPopover(
    anchor,
    (close) => {
      const total = deps.total();
      const input = textInput({
        class: "page-jump-input field-input",
        value: String(deps.currentPage()),
        inputmode: "numeric",
        placeholder: total === null ? "" : `1–${total}`,
        "aria-label": total === null ? "Go to page" : `Go to page, 1 to ${total}`,
        "aria-describedby": "page-jump-hint",
      });
      const error = el("p", { class: "page-jump-error", role: "alert", hidden: "hidden" });
      const submit = buttonEl({
        class: "btn btn-primary btn-small page-jump-submit",
        type: "submit",
        text: "Go",
      });
      const form = el(
        "form",
        { class: "page-jump", novalidate: "" },
        el("label", { class: "page-jump-label", for: "page-jump-input" }, "Go to page"),
        el("span", { class: "page-jump-row" }, input, submit),
        el("span", {
          id: "page-jump-hint",
          class: "page-jump-hint",
          text: total === null ? "" : `of ${total} pages`,
        }),
        error,
      );
      input.id = "page-jump-input";

      const showError = (message: string): void => {
        error.textContent = message;
        error.hidden = false;
        input.setAttribute("aria-invalid", "true");
        input.focus();
      };

      form.addEventListener(
        "submit",
        (event) => {
          event.preventDefault();
          const pageNum = parsePageInput(input.value);
          const limit = deps.total();
          if (pageNum === null || pageNum < 1 || (limit !== null && pageNum > limit)) {
            showError(
              limit === null ? "Enter a page number." : `Enter a page between 1 and ${limit}.`,
            );
            return;
          }
          error.hidden = true;
          input.removeAttribute("aria-invalid");
          submit.disabled = true;
          submit.textContent = "Loading…";
          const settle = (): void => {
            submit.disabled = false;
            submit.textContent = "Go";
          };
          resolvePageHref(deps.galleryHref(), pageNum, deps.fetchGallery).then(
            (href) => {
              if (deps.signal.aborted) {
                return;
              }
              if (href === null) {
                settle();
                showError(`Page ${pageNum} was not found in the gallery listing.`);
                return;
              }
              close();
              deps.navigate(href);
            },
            () => {
              if (deps.signal.aborted) {
                return;
              }
              settle();
              showError("Could not load the gallery listing. Try again.");
            },
          );
        },
        { signal: deps.signal },
      );

      // The panel is appended synchronously after this builder runs, so a microtask lands after
      // the input exists in the document and can take the focus the popover just moved.
      queueMicrotask(() => {
        if (!anchor.isConnected) {
          return;
        }
        try {
          input.focus();
          input.select();
        } catch {
          // Test DOMs may not implement select(); the focus above still landed.
        }
      });

      return { content: el("div", { class: "page-jump-panel-wrap" }, form) };
    },
    {
      role: "dialog",
      label: "Go to page",
      className: "page-jump-panel",
      align: "end",
      autoFocus: true,
    },
    deps.signal,
  );
}
