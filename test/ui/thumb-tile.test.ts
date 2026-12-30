import { beforeEach, describe, expect, test } from "bun:test";

import type { GalleryThumb } from "../../src/types";
import { thumbTile } from "../../src/ui/thumb-tile";
import { installDom } from "./dom";

const thumb: GalleryThumb = {
  href: "https://e-hentai.org/s/hash/123456-2",
  label: 2,
  sprite: "https://img.example/sprite1.jpg",
  x: 100,
  size: { width: 100, height: 140 },
  spriteCount: 4,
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
    expect(link.style.width).toBe("");
    expect(link.style.getPropertyValue("--scale")).toBe("");
    expect(link.style.aspectRatio).toBe("100 / 140");
    expect(link.style.getPropertyValue("--sprite-x")).toBe("100px");
    expect(link.style.getPropertyValue("--sprite-w")).toBe("100px");
    expect(link.style.getPropertyValue("--sprite-count")).toBe("4");
    expect(link.dataset.sprite).toBe(thumb.sprite);
    expect(cell.style.getPropertyValue("--thumb-ratio")).toBe("1.4");
    const caption = cell.querySelector(".thumb-page");
    expect(caption?.textContent).toBe("Page 2");
    expect(caption?.getAttribute("aria-hidden")).toBe("true");
  });

  test("painted at a fixed width, it carries its own size and scale", () => {
    const { link } = thumbTile(thumb, true, 56);

    expect(link.className).toBe("thumb is-loaded");
    expect(link.style.backgroundImage).toContain(thumb.sprite);
    expect(link.style.width).toBe("56px");
    expect(link.style.getPropertyValue("--scale")).toBe("0.56");
  });

  test("a thumb with no declared size or href keeps the assumed cell and no link target", () => {
    const { link } = thumbTile({ ...thumb, href: null, size: null }, true, 56);

    expect(link.getAttribute("href")).toBeNull();
    expect(link.style.aspectRatio).toBe("100 / 100");
    expect(link.style.getPropertyValue("--sprite-w")).toBe("100px");
    expect(link.style.getPropertyValue("--scale")).toBe("0.56");
  });
});
