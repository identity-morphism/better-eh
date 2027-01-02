import { beforeEach, describe, expect, test } from "bun:test";

import type { GalleryThumb } from "../../src/types";
import { paintSprite, thumbTile } from "../../src/ui/thumb-tile";
import { installDom } from "./dom";

const thumb: GalleryThumb = {
  href: "https://e-hentai.org/s/hash/123456-2",
  label: 2,
  sprite: "https://img.example/sprite1.jpg",
  x: 100,
  size: { width: 100, height: 140 },
};

beforeEach(() => {
  installDom();
});

describe("thumbTile", () => {
  test("unpainted and fluid, it leaves the sprite for the gallery's viewport observer", () => {
    const { cell, link } = thumbTile(thumb, false);

    expect(cell.className).toBe("thumb-cell");
    expect(cell.getAttribute("data-page")).toBe("2");
    expect(cell.contains(link)).toBe(true);
    expect(link.getAttribute("href")).toBe(thumb.href);
    expect(link.getAttribute("aria-label")).toBe("Page 2");
    expect(link.className).toBe("thumb");
    expect(link.style.backgroundImage).toBe("");
    expect(link.style.width).toBe("min(100%, 100px)");
    expect(link.style.aspectRatio).toBe("100 / 140");
    expect(link.dataset.spriteX).toBe("100");
    expect(link.dataset.spriteWidth).toBe("100");
    expect(link.dataset.sprite).toBe(thumb.sprite);
    expect(cell.style.getPropertyValue("--thumb-ratio")).toBe("1.4");
    const caption = cell.querySelector(".thumb-page");
    expect(caption?.textContent).toBe("Page 2");
    expect(caption?.getAttribute("aria-hidden")).toBe("true");
  });

  test("painted at a fixed width, it keeps that width", () => {
    const { link } = thumbTile(thumb, true, 56);

    expect(link.style.width).toBe("56px");
  });

  test("a thumb with no declared size or href keeps the assumed cell and no link target", () => {
    const { link } = thumbTile({ ...thumb, href: null, size: null }, false, 56);

    expect(link.getAttribute("href")).toBeNull();
    expect(link.style.aspectRatio).toBe("100 / 100");
    expect(link.dataset.spriteWidth).toBe("100");
  });
});

describe("paintSprite", () => {
  const load = (link: HTMLAnchorElement, naturalWidth: number): void => {
    const sheet = paintSprite(link);
    if (sheet === null) {
      throw new Error("tile has no sprite");
    }
    Object.defineProperty(sheet, "naturalWidth", { value: naturalWidth });
    sheet.dispatchEvent(new Event("load"));
  };

  test("sizes from the sheet's real width when a tall tile is narrower than its slot", () => {
    // Second 100px tile of a sheet with four 200px slots.
    const { link } = thumbTile({ ...thumb, x: -200, size: { width: 100, height: 300 } }, false);

    load(link, 800);

    expect(link.classList.contains("is-loaded")).toBe(true);
    expect(link.style.backgroundImage).toContain(thumb.sprite);
    expect(link.style.backgroundSize).toBe("800% auto");
    expect(Number.parseFloat(link.style.backgroundPositionX)).toBeCloseTo((200 / 700) * 100);
  });

  test("a sheet exactly one tile wide stays at the origin", () => {
    const { link } = thumbTile({ ...thumb, x: 0 }, false);

    load(link, 100);

    expect(link.style.backgroundPositionX).toBe("0%");
  });
});
