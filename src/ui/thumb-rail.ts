/**
 * The reader's thumbnail rail: one sprite tile per thumbnail of the thumb page the page-jump cache
 * has already loaded.
 *
 * The rail fetches nothing. Thumbnails arrive from `loadedThumbs` in `page-jump`, so the rail stays
 * hidden until the reader mount (or the first jump) warms that cache, and it never browses thumb
 * pages the cache has not loaded. Tiles come from the shared `thumbTile` builder (see
 * `thumb-tile`), painted immediately at the fixed rail width in place of the gallery grid's
 * deferred viewport paint.
 */

import type { GalleryThumb } from "../types";
import { thumbTile } from "./thumb-tile";
import type { ThumbTile } from "./thumb-tile";

/** Rail tile width in px; each tile's height follows its declared sprite aspect. */
const TILE_WIDTH = 56;

/** What the rail needs from the reader: view lifetime, and navigation for a plain click. */
export interface ThumbRailDeps {
  /** View lifetime; aborting it drops the delegated click listener. */
  signal: AbortSignal;
  /** Navigate to a tile's viewer URL (the page-jump path assigns this). */
  navigate: (href: string) => void;
}

/** The mounted rail: tile updates per loaded thumb page, plus teardown. */
export interface ThumbRail {
  /** Render `thumbs`, marking `currentPage` and centring its tile. Empty hides the rail. */
  update(thumbs: readonly GalleryThumb[], currentPage: number): void;
  /** Remove every tile and hide the rail. */
  stop(): void;
}

/** Create the rail bound to its shell element; tiles are keyed by page so turns update in place. */
export function createThumbRail(root: HTMLElement, deps: ThumbRailDeps): ThumbRail {
  const tiles = new Map<number, ThumbTile>();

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

  return {
    update(thumbs, currentPage) {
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
        ordered.push(tile.cell);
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
      // No smooth behaviour is requested, so centring is instant at every motion setting —
      // the same default the combobox and gallery landing scrolls use.
      if (currentCell !== null && typeof currentCell.scrollIntoView === "function") {
        currentCell.scrollIntoView({ block: "nearest", inline: "center" });
      }
    },
    stop() {
      root.replaceChildren();
      root.hidden = true;
      tiles.clear();
    },
  };
}
