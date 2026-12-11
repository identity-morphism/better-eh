/**
 * The reader's thumbnail rail: one sprite tile per thumbnail of the thumb page the page-jump cache
 * has already loaded.
 *
 * The rail fetches nothing. Thumbnails arrive from `loadedThumbs` in `page-jump`, so the rail stays
 * hidden until the reader mount (or the first jump) warms that cache, and it never browses thumb
 * pages the cache has not loaded. Tiles reuse the gallery grid's sprite protocol (`.thumb`,
 * `.thumb-cell`, `.thumb-page`, the `--sprite-*` variables, and an immediate `is-loaded` paint in
 * place of the gallery's viewport observer) at a fixed rail width, with `--scale` carrying each
 * tile's own width ratio so taller and shorter sprite cells keep their aspect.
 */

import type { GalleryThumb } from "../types";
import { el } from "./dom";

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

interface Tile {
  cell: HTMLElement;
  link: HTMLAnchorElement;
}

/** One clickable sprite tile, built exactly like a gallery grid cell (see `views/gallery`). */
function buildTile(thumb: GalleryThumb, href: string): Tile {
  const link = el("a", {
    class: "thumb is-loaded",
    href,
    "aria-label": `Page ${thumb.label}`,
  });
  // A tile whose sprite declares no size keeps the grid's assumed 100px cell.
  const width = thumb.size?.width ?? 100;
  const height = thumb.size?.height ?? 100;
  link.style.width = `${TILE_WIDTH}px`;
  link.style.aspectRatio = `${width} / ${height}`;
  link.style.backgroundImage = `url("${thumb.sprite}")`;
  link.style.setProperty("--sprite-x", `${thumb.x}px`);
  link.style.setProperty("--sprite-w", `${width}px`);
  link.style.setProperty("--sprite-count", String(thumb.spriteCount));
  link.style.setProperty("--scale", String(TILE_WIDTH / width));
  link.dataset.sprite = thumb.sprite;
  const cell = el(
    "div",
    { class: "thumb-cell", "data-page": String(thumb.label) },
    link,
    el("span", { class: "thumb-page", text: `Page ${thumb.label}`, "aria-hidden": "true" }),
  );
  return { cell, link };
}

/** Create the rail bound to its shell element; tiles are keyed by page so turns update in place. */
export function createThumbRail(root: HTMLElement, deps: ThumbRailDeps): ThumbRail {
  const tiles = new Map<number, Tile>();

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
        const href = thumb.href;
        if (thumb.label < 1 || href === null) {
          continue;
        }
        seen.add(thumb.label);
        let tile = tiles.get(thumb.label);
        if (tile === undefined) {
          tile = buildTile(thumb, href);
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
