import { beforeEach, describe, expect, test } from "bun:test";

import { Element as LinkedomElement } from "linkedom";

import type { GalleryThumb } from "../../src/types";
import { createThumbRail } from "../../src/ui/thumb-rail";
import { dispatchClick } from "../ui/async";
import { installDom, requireNode } from "../ui/dom";

/** Thumbnails `start..end` with sprite cells side by side, as the gallery parser reads them. */
function thumbs(start: number, end: number): GalleryThumb[] {
  return Array.from({ length: end - start + 1 }, (_, index) => {
    const label = start + index;
    return {
      href: `https://e-hentai.org/s/hash/123456-${label}`,
      label,
      sprite: "https://img.example/sprite1.jpg",
      x: index * 100,
      size: { width: 100, height: 140 },
      spriteCount: 4,
    };
  });
}

interface ScrollCall {
  node: Element;
  options: unknown;
}

const scrollCalls: ScrollCall[] = [];
const navigations: string[] = [];

let root: HTMLElement;
let rail: ReturnType<typeof createThumbRail>;

function tile(label: number): HTMLAnchorElement {
  return requireNode<HTMLAnchorElement>(root, `a.thumb[aria-label="Page ${label}"]`);
}

beforeEach(() => {
  installDom();
  root = document.createElement("nav");
  root.hidden = true;
  document.body.append(root);
  scrollCalls.length = 0;
  navigations.length = 0;
  (LinkedomElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView =
    function scrollIntoView(this: Element, options?: unknown) {
      scrollCalls.push({ node: this, options });
    };
  rail = createThumbRail(root, {
    signal: new AbortController().signal,
    navigate: (href) => {
      navigations.push(href);
    },
  });
});

describe("createThumbRail", () => {
  test("offers arrows only toward thumbnails that exist, and asks for the next block", () => {
    const asked: number[] = [];
    const paged = createThumbRail(root, {
      signal: new AbortController().signal,
      navigate: () => undefined,
      browse: (pageNum) => {
        asked.push(pageNum);
      },
    });
    paged.update(thumbs(1, 3), 2, 9);
    expect(root.querySelector(".rail-step-prev")).toBeNull();
    dispatchClick(requireNode<HTMLElement>(root, ".rail-step-next"));

    paged.update(thumbs(7, 9), 2, 9);
    expect(root.querySelector(".rail-step-next")).toBeNull();
    dispatchClick(requireNode<HTMLElement>(root, ".rail-step-prev"));
    expect(asked).toEqual([4, 6]);
  });

  test("marks tiles with their prefetch state, before or after they paint", () => {
    rail.mark(new Map([[3, "ready"]]));
    rail.update(thumbs(1, 3), 2);
    const state = (label: number): string | undefined =>
      requireNode<HTMLElement>(root, `[data-page="${label}"]`).dataset.state;
    expect(state(3)).toBe("ready");

    rail.mark(new Map([[1, "loading"]]));
    expect(state(1)).toBe("loading");
    expect(state(3)).toBeUndefined();
    expect(root.querySelector('[data-page="1"] a')?.getAttribute("aria-label")).toBe(
      "Page 1, downloading image",
    );
  });

  test("renders one labelled sprite tile per thumb, with its href and caption", () => {
    rail.update(thumbs(1, 3), 2);

    expect(root.hidden).toBe(false);
    expect([...root.querySelectorAll("a.thumb")].map((node) => node.getAttribute("href"))).toEqual([
      "https://e-hentai.org/s/hash/123456-1",
      "https://e-hentai.org/s/hash/123456-2",
      "https://e-hentai.org/s/hash/123456-3",
    ]);
    expect([...root.querySelectorAll(".thumb-page")].map((node) => node.textContent)).toEqual([
      "Page 1",
      "Page 2",
      "Page 3",
    ]);
    const first = tile(1);
    expect(first.dataset.sprite).toBe("https://img.example/sprite1.jpg");
    expect(first.classList.contains("is-loaded")).toBe(true);
    expect(first.style.getPropertyValue("--sprite-x")).toBe("0px");
    expect(tile(2).style.getPropertyValue("--sprite-x")).toBe("100px");
    expect(first.style.getPropertyValue("--sprite-count")).toBe("4");
  });

  test("a plain click navigates through the callback and a modified click does not", () => {
    rail.update(thumbs(1, 3), 2);

    const plain = new Event("click", { bubbles: true, cancelable: true });
    Object.assign(plain, {
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
    });
    expect(tile(3).dispatchEvent(plain)).toBe(false);
    expect(navigations).toEqual(["https://e-hentai.org/s/hash/123456-3"]);

    const modified = new Event("click", { bubbles: true, cancelable: true });
    Object.assign(modified, {
      button: 0,
      metaKey: false,
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
    });
    expect(tile(1).dispatchEvent(modified)).toBe(true);
    expect(navigations).toHaveLength(1);

    dispatchClick(tile(2));
    expect(navigations).toEqual([
      "https://e-hentai.org/s/hash/123456-3",
      "https://e-hentai.org/s/hash/123456-2",
    ]);
  });

  test("marks the current page and centres its tile, then moves both on a turn", () => {
    rail.update(thumbs(1, 3), 2);

    expect(
      [...root.querySelectorAll("a.thumb")].map((node) => node.getAttribute("aria-current")),
    ).toEqual([null, "page", null]);
    expect(scrollCalls).toHaveLength(1);
    expect(scrollCalls[0]?.node).toBe(requireNode(root, '.thumb-cell[data-page="2"]'));
    expect(scrollCalls[0]?.options).toEqual({ block: "nearest", inline: "center" });

    const pageTwoTile = tile(2);
    rail.update(thumbs(1, 3), 3);
    expect(tile(2)).toBe(pageTwoTile);
    expect(tile(3).getAttribute("aria-current")).toBe("page");
    expect(tile(2).getAttribute("aria-current")).toBeNull();
    expect(scrollCalls).toHaveLength(2);
    expect(scrollCalls[1]?.node).toBe(requireNode(root, '.thumb-cell[data-page="3"]'));
  });

  test("empty thumbs render nothing, and a later page replaces the tiles", () => {
    rail.update([], 1);
    expect(root.hidden).toBe(true);
    expect(root.children).toHaveLength(0);

    rail.update(
      [
        {
          href: null,
          label: 1,
          sprite: "https://img.example/sprite1.jpg",
          x: 0,
          size: { width: 100, height: 140 },
          spriteCount: 4,
        },
      ],
      1,
    );
    expect(root.hidden).toBe(true);
    expect(root.children).toHaveLength(0);

    rail.update(thumbs(1, 2), 1);
    expect(root.hidden).toBe(false);
    expect(root.querySelectorAll("a.thumb")).toHaveLength(2);

    rail.update(thumbs(26, 27), 26);
    expect(
      [...root.querySelectorAll("a.thumb")].map((node) => node.getAttribute("aria-label")),
    ).toEqual(["Page 26", "Page 27"]);

    rail.stop();
    expect(root.hidden).toBe(true);
    expect(root.children).toHaveLength(0);
  });
});
