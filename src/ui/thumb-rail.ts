/**
 * The reader's thumbnail rail: one sprite tile per thumbnail of the thumb page the page-jump cache
 * has already loaded.
 *
 * The rail fetches nothing. Thumbnails arrive from `loadedThumbs` in `page-jump`, which the reader
 * fills, so the rail stays hidden until that cache holds a thumb page. Tiles come from the shared
 * `thumbTile` builder (see `thumb-tile`), painted immediately at the fixed rail width in place of
 * the gallery grid's deferred viewport paint.
 */

import type { PrefetchSlot } from "../fetch/prefetch";
import type { GalleryThumb } from "../types";
import { buttonEl, icon } from "./dom";
import { thumbTile } from "./thumb-tile";
import type { ThumbTile } from "./thumb-tile";

/** Rail tile width in px; each tile's height follows its declared sprite aspect. */
const TILE_WIDTH = 56;
const PREVIEW_WIDTH = 220;

/** A nearby page's image state, as its tile shows it; the current page has its own mark. */
export type ThumbMark = Exclude<PrefetchSlot["image"], "current">;

const MARK_TEXT: Record<ThumbMark, string> = {
  loading: "downloading image",
  ready: "image ready",
  failed: "image failed",
  skipped: "over budget",
};

/** What the rail needs from the reader: view lifetime, and navigation for a plain click. */
export interface ThumbRailDeps {
  /** View lifetime; aborting it drops the delegated click listener. */
  signal: AbortSignal;
  /** Navigate to a tile's viewer URL (the page-jump path assigns this). */
  navigate: (href: string) => void;
  /** Show the thumbnails around `pageNum` without leaving the current page. */
  browse?: (pageNum: number) => void;
}

/** The mounted rail: tile updates per loaded thumb page, plus teardown. */
export interface ThumbRail {
  /** Render `thumbs`, marking `currentPage` and centring its tile. Empty hides the rail. */
  update(thumbs: readonly GalleryThumb[], currentPage: number, total?: number | null): void;
  /** Replace the prefetch marks, keyed by page number; tiles not named lose theirs. */
  mark(marks: ReadonlyMap<number, ThumbMark>): void;
  /** Remove every tile and hide the rail. */
  stop(): void;
}

/** Create the rail bound to its shell element; tiles are keyed by page so turns update in place. */
export function createThumbRail(root: HTMLElement, deps: ThumbRailDeps): ThumbRail {
  const tiles = new Map<number, ThumbTile>();
  let marks: ReadonlyMap<number, ThumbMark> = new Map();

  const paintMark = (label: number, tile: ThumbTile): void => {
    const mark = marks.get(label);
    if (mark === undefined) {
      delete tile.cell.dataset.state;
      tile.link.removeAttribute("title");
      tile.link.setAttribute("aria-label", `Page ${label}`);
      return;
    }
    tile.cell.dataset.state = mark;
    tile.link.title = `Page ${label} — ${MARK_TEXT[mark]}`;
    tile.link.setAttribute("aria-label", `Page ${label}, ${MARK_TEXT[mark]}`);
  };

  // One delegated listener survives tile reuse: a plain click navigates through the reader's
  // own path, while a modified click keeps the link's native new-tab behaviour.
  root.addEventListener(
    "click",
    (event) => {
      const link = (event.target as Element | null)?.closest("a.thumb");
      if (link === null || link === undefined) {
        return;
      }
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      deps.navigate(link.getAttribute("href") ?? "");
    },
    { signal: deps.signal },
  );

  const shown = new Map<HTMLAnchorElement, GalleryThumb>();
  let preview: HTMLElement | null = null;
  let edges: [first: number, last: number] = [1, 0];

  const step = (side: "prev" | "next"): HTMLButtonElement => {
    const button = buttonEl({
      class: `rail-step rail-step-${side}`,
      "aria-label": side === "prev" ? "Earlier thumbnails" : "Later thumbnails",
    });
    button.append(icon(side === "prev" ? "arrowLeft" : "arrowRight"));
    button.addEventListener(
      "click",
      () => deps.browse?.(side === "prev" ? edges[0] - 1 : edges[1] + 1),
      { signal: deps.signal },
    );
    return button;
  };
  const earlier = step("prev");
  const later = step("next");

  const hidePreview = (): void => {
    preview?.remove();
    preview = null;
  };
  // A 56px tile is enough to place yourself, not to recognise a page.
  root.addEventListener(
    "pointerover",
    (event) => {
      const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a.thumb");
      const thumb = link ? shown.get(link) : undefined;
      if (!link || thumb === undefined || event.pointerType !== "mouse") {
        return;
      }
      hidePreview();
      preview = thumbTile(thumb, true, PREVIEW_WIDTH).cell;
      preview.className = "rail-preview";
      preview.setAttribute("aria-hidden", "true");
      const box = link.getBoundingClientRect();
      const left = box.left + box.width / 2 - PREVIEW_WIDTH / 2;
      preview.style.left = `${Math.max(8, Math.min(window.innerWidth - PREVIEW_WIDTH - 8, left))}px`;
      preview.style.bottom = `${window.innerHeight - root.getBoundingClientRect().top + 8}px`;
      root.after(preview);
    },
    { signal: deps.signal },
  );
  root.addEventListener("pointerout", hidePreview, { signal: deps.signal });

  return {
    update(thumbs, currentPage, total = null) {
      hidePreview();
      shown.clear();
      const seen = new Set<number>();
      const ordered: HTMLElement[] = [];
      let currentCell: HTMLElement | null = null;
      for (const thumb of thumbs) {
        // A tile without a viewer URL cannot navigate anywhere, exactly as the jump cache skips it.
        if (thumb.label < 1 || thumb.href === null) {
          continue;
        }
        seen.add(thumb.label);
        let tile = tiles.get(thumb.label);
        if (tile === undefined) {
          tile = thumbTile(thumb, true, TILE_WIDTH);
          tiles.set(thumb.label, tile);
        }
        if (thumb.label === currentPage) {
          tile.link.setAttribute("aria-current", "page");
          currentCell = tile.cell;
        } else {
          tile.link.removeAttribute("aria-current");
        }
        paintMark(thumb.label, tile);
        shown.set(tile.link, thumb);
        ordered.push(tile.cell);
      }
      const labels = [...seen];
      edges = [Math.min(...labels), Math.max(...labels)];
      if (ordered.length > 0 && edges[0] > 1) {
        ordered.unshift(earlier);
      }
      if (seen.size > 0 && total !== null && edges[1] < total) {
        ordered.push(later);
      }
      for (const [label, tile] of tiles) {
        if (!seen.has(label)) {
          tile.cell.remove();
          tiles.delete(label);
        }
      }
      const current = [...root.children];
      if (
        current.length !== ordered.length ||
        current.some((node, index) => node !== ordered[index])
      ) {
        root.replaceChildren(...ordered);
      }
      root.hidden = ordered.length === 0;
      // No smooth behaviour is requested, so centring is instant at every motion setting,
      // the same default the combobox and gallery landing scrolls use.
      if (currentCell !== null && typeof currentCell.scrollIntoView === "function") {
        currentCell.scrollIntoView({ block: "nearest", inline: "center" });
      }
    },
    mark(next) {
      marks = next;
      for (const [label, tile] of tiles) {
        paintMark(label, tile);
      }
    },
    stop() {
      hidePreview();
      shown.clear();
      root.replaceChildren();
      root.hidden = true;
      tiles.clear();
    },
  };
}
