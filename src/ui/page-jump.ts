/**
 * Reader page jump: "Go to page" from the counter or the jump key.
 *
 * A viewer document carries only the current page's links, so the first jump fetches the gallery
 * document (background priority) and reads its thumbnails. Thumbs are cached per gallery for the
 * reader session, so a later jump to a page whose thumbnail page was already fetched costs no
 * request. Galleries paginate their thumbnails, so a jump beyond the fetched range costs one extra
 * fetch of the exact thumbnail page (`?p=<index>`) holding the target page.
 */

import { zeroBasedPageUrl } from "../parse/url";
import { parsePageInput } from "../strings";
import type { GalleryData, GalleryThumb } from "../types";
import { buttonEl, el, textInput } from "./dom";

/** The slice of a parsed gallery document the jump resolution needs. */
export type GallerySlice = Pick<GalleryData, "thumbs" | "pageCount" | "thumbPageSize" | "nextHref">;

/** Fetch one gallery document (or one of its thumbnail pages) and parse the slice. */
export type FetchGallery = (url: string) => Promise<GallerySlice>;

interface ThumbCache {
  /** Page number to viewer URL, from every thumbnail fetched this session. */
  hrefs: Map<number, string>;
  /** Thumbnails of every fetched thumb page, by its `?p=` index, for the reader rail. */
  pages: Map<number, GalleryThumb[]>;
  /** Next thumbnail-page address per fetched index, so seeded pages answer appends too. */
  nexts: Map<number, string | null>;
  /** Thumbnails per gallery page, learned from the first fetched document. */
  perPage: number | null;
  /** True when the first document already held every thumbnail (no next page). */
  complete: boolean;
  /** Thumbnail-page indexes already fetched this session. */
  fetchedPages: Set<number>;
}

/** Session thumb caches, keyed by gallery address without its thumbnail-page parameter. */
const caches = new Map<string, ThumbCache>();

/** Galleries whose thumb pages stay resident; the least recently used one refetches on its return. */
const CACHE_LIMIT = 8;

/** Forget every cached thumbnail page, as when a reader session ends. */
export function resetPageJumpCache(): void {
  caches.clear();
}

/** Forget one gallery's cached thumbnail pages (its route was invalidated after a mutation). */
export function forgetThumbPages(galleryUrl: string): void {
  caches.delete(cacheKey(galleryUrl));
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
  return zeroBasedPageUrl(galleryUrl, index);
}

function ingest(cache: ThumbCache, slice: GallerySlice, fetchedIndex: number): void {
  for (const thumb of slice.thumbs) {
    if (thumb.label >= 1 && thumb.href !== null) {
      cache.hrefs.set(thumb.label, thumb.href);
    }
  }
  cache.pages.set(fetchedIndex, [...slice.thumbs]);
  cache.nexts.set(fetchedIndex, slice.nextHref);
  cache.fetchedPages.add(fetchedIndex);
  if (fetchedIndex === 0) {
    // Only the first thumbnail page is guaranteed full, unless it is also the last; the parser
    // already inferred the size from the range line, so trust it when it could.
    cache.perPage = slice.thumbPageSize ?? (slice.thumbs.length || null);
    cache.complete = slice.nextHref === null;
  }
}

function cacheFor(galleryUrl: string): ThumbCache {
  const key = cacheKey(galleryUrl);
  let cache = caches.get(key);
  if (cache === undefined) {
    cache = {
      hrefs: new Map(),
      pages: new Map(),
      nexts: new Map(),
      perPage: null,
      complete: false,
      fetchedPages: new Set(),
    };
    caches.set(key, cache);
    while (caches.size > CACHE_LIMIT) {
      const oldest = caches.keys().next().value;
      if (oldest === undefined || oldest === key) {
        break;
      }
      caches.delete(oldest);
    }
  } else {
    // Touching a gallery re-inserts it, so the map's insertion order stays least-recently-used and
    // the eviction above drops the gallery the reader has gone longest without.
    caches.delete(key);
    caches.set(key, cache);
  }
  return cache;
}

/**
 * Record one parsed thumbnail page fetched outside the reader (a gallery append), so the reader's
 * jump resolution and rail see the same page without refetching it — and, through
 * {@link thumbPageAt}, the gallery's own appends can later answer from what the reader fetched.
 */
export function seedThumbPage(
  galleryUrl: string,
  index: number,
  page: { thumbs: readonly GalleryThumb[]; next: string | null },
): void {
  const cache = cacheFor(galleryUrl);
  for (const thumb of page.thumbs) {
    if (thumb.label >= 1 && thumb.href !== null) {
      cache.hrefs.set(thumb.label, thumb.href);
    }
  }
  cache.pages.set(index, [...page.thumbs]);
  cache.nexts.set(index, page.next);
  cache.fetchedPages.add(index);
  if (index === 0) {
    cache.perPage = page.thumbs.length || cache.perPage;
    cache.complete = page.next === null;
  }
}

/** The cached thumbnail page at one `?p=` index, or undefined when it was never fetched. */
export function thumbPageAt(
  galleryUrl: string,
  index: number,
): { thumbs: readonly GalleryThumb[]; next: string | null } | undefined {
  const cache = caches.get(cacheKey(galleryUrl));
  const thumbs = cache?.pages.get(index);
  if (cache === undefined || thumbs === undefined || !cache.nexts.has(index)) {
    return undefined;
  }
  return { thumbs, next: cache.nexts.get(index) ?? null };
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

/**
 * The cached thumbnails of the fetched thumb page holding `currentPage`, for the reader rail.
 *
 * A gallery whose loaded pages do not hold the current page still has a loaded page to show, so the
 * earliest fetched page stands in. Nothing fetched yet (or a gallery never seen) reads as no
 * thumbnails, and the rail stays hidden. Fetching stays `resolvePageHref`'s job alone.
 */
export function loadedThumbs(galleryUrl: string, currentPage: number): readonly GalleryThumb[] {
  const cache = caches.get(cacheKey(galleryUrl));
  if (cache === undefined || cache.pages.size === 0) {
    return [];
  }
  let firstIndex: number | null = null;
  let first: readonly GalleryThumb[] = [];
  for (const [index, thumbs] of cache.pages) {
    if (firstIndex === null || index < firstIndex) {
      firstIndex = index;
      first = thumbs;
    }
    if (thumbs.some((thumb) => thumb.label === currentPage)) {
      return thumbs;
    }
  }
  return first;
}

/** What the jump control reads from the reader, refreshed on every open. */
export interface PageJumpDeps {
  /** View lifetime; aborting it tears the editor down and cancels an in-flight fetch. */
  signal: AbortSignal;
  /** The gallery address whose thumbnails resolve page numbers. */
  galleryHref: () => string | null;
  /** Total pages in the gallery, when the current counter carries one. */
  total: () => number | null;
  /** The page currently shown, used to prefill the field. */
  currentPage: () => number;
  /** Fetch and parse one gallery document or thumbnail page. */
  fetchGallery: FetchGallery;
  /** Navigate to the resolved viewer URL. */
  navigate: (href: string) => void;
  /** Element the editor mounts into, clear of the HUD stack it must outlive. */
  mount: () => HTMLElement;
}

/** The counter's inline page editor: toggle and inspect it like a popover, without the panel. */
export interface PageJumpControl {
  toggle(): void;
  open(): void;
  close(): void;
  isOpen(): boolean;
}

/**
 * Inline Go-to-page editor, find-bar style at the bottom center.
 *
 * The reader HUD is borderless scrim text over full-bleed art, so the jump stays a plain text field
 * instead of importing the topbar's card popover: opening hides the counter button and centers the
 * field at the bottom, with the total kept as static text after it (`[17] / 500`). Enter or the
 * small Go text submits; Escape or losing focus cancels and the counter returns. Invalid numbers
 * and fetch failures keep the field open with the reason printed under the row, instead of
 * navigating anywhere guessed.
 */
export function bindPageJump(anchor: HTMLElement, deps: PageJumpDeps): PageJumpControl {
  let edit: HTMLFormElement | null = null;
  /* Disabling the focused field on submit fires `focusout` with no related target in real
     browsers, which would cancel the editor before the fetch settles (and detach the node
     `fail` then writes to). While submitting, blur never cancels. */
  let submitting = false;
  /* Whoever opened the editor (counter click or the jump key) gets focus back, not always the
     counter. */
  let invoker: HTMLElement | null = null;

  const close = (restoreFocus = true): void => {
    if (edit === null) {
      return;
    }
    // Clear the slot before removing: detaching the focused field fires `focusout`
    // synchronously, whose handler re-enters close(); with `edit` already null the
    // inner call returns instead of removing the same form twice, which throws.
    const form = edit;
    edit = null;
    submitting = false;
    form.remove();
    anchor.hidden = false;
    anchor.setAttribute("aria-expanded", "false");
    // The controlled form is gone; a dangling `aria-controls` would name nothing.
    anchor.removeAttribute("aria-controls");
    if (restoreFocus) {
      const target =
        invoker !== null && document.contains(invoker) && invoker !== anchor ? invoker : anchor;
      target.focus();
    }
    invoker = null;
  };

  const open = (): void => {
    if (edit !== null) {
      return;
    }
    const total = deps.total();
    const current = deps.currentPage();
    const field = textInput({
      class: "page-jump-input",
      value: String(current),
      size: String(Math.max(total ?? current, current)).length,
      inputmode: "numeric",
      "aria-label": total === null ? "Go to page" : `Go to page, 1 to ${total}`,
    });
    const go = buttonEl({ class: "page-jump-go", type: "submit", text: "Go" });
    const error = el("p", {
      class: "page-jump-error",
      id: "page-jump-error",
      role: "alert",
      hidden: "hidden",
    });
    // The error sits above the row: the form is anchored to the bottom edge, so a line below
    // the row would push the field upward every time an error appears.
    const form = el(
      "form",
      { class: "page-jump-edit", id: "page-jump-edit", novalidate: "" },
      error,
      el(
        "span",
        { class: "page-jump-row" },
        field,
        total === null
          ? null
          : el("span", { class: "page-jump-total", "aria-hidden": "true", text: `/ ${total}` }),
        go,
      ),
    );
    edit = form;
    submitting = false;
    const active = document.activeElement;
    invoker =
      active instanceof HTMLElement && active !== document.body && document.contains(active)
        ? active
        : null;
    anchor.hidden = true;
    anchor.setAttribute("aria-expanded", "true");
    anchor.setAttribute("aria-controls", "page-jump-edit");
    deps.mount().append(form);

    const fail = (message: string): void => {
      submitting = false;
      field.disabled = false;
      go.disabled = false;
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", "page-jump-error");
      error.textContent = message;
      error.hidden = false;
      field.focus();
      try {
        field.select();
      } catch {
        // Test DOMs may not implement select(); the focus above still landed.
      }
    };

    form.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        const pageNum = parsePageInput(field.value);
        const limit = deps.total();
        if (pageNum === null || pageNum < 1 || (limit !== null && pageNum > limit)) {
          fail(limit === null ? "Enter a page number." : `Enter a page between 1 and ${limit}.`);
          return;
        }
        error.hidden = true;
        field.removeAttribute("aria-invalid");
        field.removeAttribute("aria-describedby");
        submitting = true;
        field.disabled = true;
        go.disabled = true;
        const galleryHref = deps.galleryHref();
        if (galleryHref === null) {
          fail("This page does not link back to its gallery.");
          field.disabled = false;
          go.disabled = false;
          return;
        }
        resolvePageHref(galleryHref, pageNum, deps.fetchGallery).then(
          (href) => {
            if (deps.signal.aborted) {
              return;
            }
            if (href === null) {
              fail(`Page ${pageNum} was not found in the gallery listing.`);
              return;
            }
            close(false);
            deps.navigate(href);
          },
          () => {
            if (!deps.signal.aborted) {
              fail("Could not load the gallery listing. Try again.");
            }
          },
        );
      },
      { signal: deps.signal },
    );

    form.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          // Mid-submit the fetch still owns the outcome: closing here would navigate (or
          // write the failure into a detached field) when it settles. The error path reopens
          // focus anyway; a success navigates as asked.
          if (!submitting) {
            close();
          }
        }
      },
      { signal: deps.signal },
    );

    form.addEventListener(
      "focusout",
      (event) => {
        if (submitting) {
          return;
        }
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !form.contains(next)) {
          close(false);
        }
      },
      { signal: deps.signal },
    );

    try {
      field.focus();
      field.select();
    } catch {
      // Test DOMs may not implement select(); the focus above still landed.
    }
  };

  deps.signal.addEventListener("abort", () => close(false), { once: true });

  return {
    toggle: () => {
      if (edit === null) {
        open();
      } else if (!submitting) {
        close();
      }
    },
    open,
    close: () => close(),
    isOpen: () => edit !== null,
  };
}
