/**
 * One gallery sprite tile, shared by the gallery grid and the reader's thumbnail rail.
 *
 * Both surfaces build the same cell (`.thumb-cell`, a linked `.thumb`, and its `Page N` caption)
 * over the same sprite protocol (`.thumb`, `paintSprite`, and `data-sprite`). The caller decides
 * only the two things the surfaces genuinely differ on:
 *
 * - Paint: the gallery passes `painted` false and calls `paintSprite` from its viewport observer as
 *   the tile nears view. The rail passes true and the tile paints at build.
 * - Width: the rail passes its fixed tile width. The gallery omits it, and the tile takes its own
 *   sprite width, shrinking to a narrower grid column.
 */

import type { GalleryThumb } from "../types";
import { el } from "./dom";

/** One built tile: the cell wrapper and the link inside it. */
export interface ThumbTile {
  cell: HTMLElement;
  link: HTMLAnchorElement;
}

/**
 * Paint `link` with its cell of the sprite sheet, or mark it missing when the sheet fails to load.
 *
 * The sheet's width has to be measured: a tile can be narrower than its slot in the sheet (tall
 * pages are), so neither the tile size nor the tile count gives it. Both values are percentages of
 * the tile, which holds at any display width.
 */
export function paintSprite(link: HTMLElement): HTMLImageElement | null {
  const sprite = link.dataset.sprite;
  if (!sprite) {
    return null;
  }
  const width = Number(link.dataset.spriteWidth);
  const x = Number(link.dataset.spriteX);
  const sheet = el("img", { alt: "" });
  sheet.addEventListener(
    "load",
    () => {
      // A percentage position is a share of the slack between tile and sheet.
      const slack = width - sheet.naturalWidth;
      link.style.backgroundImage = `url("${sprite}")`;
      link.style.backgroundSize = `${(sheet.naturalWidth / width) * 100}% auto`;
      link.style.backgroundPositionX = `${slack === 0 ? 0 : (x / slack) * 100}%`;
      link.classList.add("is-loaded");
    },
    { once: true },
  );
  sheet.addEventListener("error", () => link.classList.add("is-missing"), { once: true });
  sheet.src = sprite;
  return sheet;
}

/**
 * Build one sprite tile for `thumb`. A tile whose sprite declares no size keeps the grid's assumed
 * 100px cell.
 */
export function thumbTile(thumb: GalleryThumb, painted: boolean, width?: number): ThumbTile {
  const link = el("a", {
    class: "thumb",
    href: thumb.href,
    "aria-label": `Page ${thumb.label}`,
  });
  const spriteWidth = thumb.size?.width ?? 100;
  const spriteHeight = thumb.size?.height ?? 100;
  link.style.width = width === undefined ? `min(100%, ${spriteWidth}px)` : `${width}px`;
  link.style.aspectRatio = `${spriteWidth} / ${spriteHeight}`;
  link.dataset.sprite = thumb.sprite;
  link.dataset.spriteX = String(thumb.x);
  link.dataset.spriteWidth = String(spriteWidth);
  if (painted) {
    paintSprite(link);
  }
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
  // size at the grid's thumb width; the rail ignores it and lays its tiles out for real.
  cell.style.setProperty("--sprite-w", `${spriteWidth}px`);
  cell.style.setProperty("--thumb-ratio", String(spriteHeight / spriteWidth));
  return { cell, link };
}
