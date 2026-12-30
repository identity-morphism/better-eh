/**
 * One gallery sprite tile, shared by the gallery grid and the reader's thumbnail rail.
 *
 * Both surfaces build the same cell (`.thumb-cell`, a linked `.thumb`, and its `Page N` caption)
 * over the same sprite protocol (`.thumb`, the `--sprite-*` variables, and `data-sprite`). The
 * caller decides only the two things the surfaces genuinely differ on:
 *
 * - Paint: the gallery passes `painted` false and leaves the sprite for its viewport observer, which
 *   reads `data-sprite` and paints the tile (or marks it missing) as it nears view. The rail passes
 *   true and the tile paints at build.
 * - Width: the rail passes its fixed tile width, which also sets the tile's own `--scale`. The
 *   gallery omits it, leaving width to the grid column and `--scale` to the grid container.
 */

import type { GalleryThumb } from "../types";
import { el } from "./dom";

/** One built tile: the cell wrapper and the link inside it. */
export interface ThumbTile {
  cell: HTMLElement;
  link: HTMLAnchorElement;
}

/**
 * Build one sprite tile for `thumb`. A tile whose sprite declares no size keeps the grid's assumed
 * 100px cell.
 */
export function thumbTile(thumb: GalleryThumb, painted: boolean, width?: number): ThumbTile {
  const link = el("a", {
    class: painted ? "thumb is-loaded" : "thumb",
    href: thumb.href,
    "aria-label": `Page ${thumb.label}`,
  });
  const spriteWidth = thumb.size?.width ?? 100;
  const spriteHeight = thumb.size?.height ?? 100;
  if (width !== undefined) {
    link.style.width = `${width}px`;
  }
  link.style.aspectRatio = `${spriteWidth} / ${spriteHeight}`;
  if (painted) {
    link.style.backgroundImage = `url("${thumb.sprite}")`;
  }
  link.style.setProperty("--sprite-x", `${thumb.x}px`);
  link.style.setProperty("--sprite-w", `${spriteWidth}px`);
  link.style.setProperty("--sprite-count", String(thumb.spriteCount));
  if (width !== undefined) {
    link.style.setProperty("--scale", String(width / spriteWidth));
  }
  link.dataset.sprite = thumb.sprite;
  const cell = el(
    "div",
    {
      class: "thumb-cell",
      "data-page": String(thumb.label),
      "data-scroll-anchor": String(thumb.label),
    },
    link,
    el("span", { class: "thumb-page", text: `Page ${thumb.label}`, "aria-hidden": "true" }),
  );
  // The gallery grid's offscreen estimate (list.css) sizes a skipped cell from the sprite's own
  // aspect at the grid's thumb width; the rail ignores it and lays its tiles out for real.
  cell.style.setProperty("--thumb-ratio", String(spriteHeight / spriteWidth));
  return { cell, link };
}
