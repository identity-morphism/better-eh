import { beforeEach, describe, expect, test } from "bun:test";

import { updateSetting } from "../../src/settings";
import type { GalleryData } from "../../src/types";
import type { ViewContext } from "../../src/views/context";
import { viewContext } from "./dom";
import { GALLERY_URL, mountGallery, renderGalleryAt } from "./gallery-harness";

/** The fixture gallery's second thumbnail page: 25 thumbs a page, pages 26–50 of 60. */
const BLOCK_URL = "https://e-hentai.org/g/123456/abcdef1234/?p=1";
const LAST_URL = "https://e-hentai.org/g/123456/abcdef1234/?p=2";

let host: HTMLElement;
let data: GalleryData;
let navigations: string[];
let ctx: ViewContext;

function pagerLinks(): HTMLAnchorElement[] {
  return [...host.querySelectorAll<HTMLAnchorElement>(".gallery-paging a.pager-btn")];
}

function submitJump(page: string): void {
  const input = host.querySelector<HTMLInputElement>(".gallery-paging .pager-jump-input");
  if (input) {
    input.value = page;
  }
  host
    .querySelector<HTMLFormElement>(".gallery-paging .pager-jump")
    ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

beforeEach(async () => {
  ({ host, data } = await mountGallery());
  navigations = [];
  ctx = viewContext({
    navigate: (url) => {
      navigations.push(url);
    },
  });
  updateSetting("galleryInfiniteScroll", false);
});

describe("gallery paging", () => {
  test("first thumbnail page offers Next and Last but no First or Previous", () => {
    renderGalleryAt(host, data, ctx);

    expect(data.thumbPage).toBe(1);
    expect(data.thumbPageCount).toBe(3);
    expect(pagerLinks().map((link) => link.textContent)).toEqual(["Next", "Last"]);
    expect(pagerLinks().map((link) => link.getAttribute("href"))).toEqual([BLOCK_URL, LAST_URL]);
    expect(host.querySelector<HTMLInputElement>(".gallery-paging .pager-jump-input")?.value).toBe(
      "1",
    );
    expect(host.querySelector(".gallery-cover img")?.getAttribute("style")).toContain(
      "view-transition-name:gallery-cover-123456",
    );
  });

  test("page numbers are clickable beside the direction links", () => {
    renderGalleryAt(host, data, ctx);

    const numbers = [...host.querySelectorAll<HTMLAnchorElement>(".gallery-paging a.pager-num")];
    expect(numbers.map((link) => link.textContent)).toEqual(["2", "3"]);
    expect(numbers.map((link) => link.getAttribute("href"))).toEqual([BLOCK_URL, LAST_URL]);
    // The current page is marked, not linked, so it cannot navigate to itself.
    expect(host.querySelector(".gallery-paging .pager-num.is-current")?.textContent).toContain("1");
  });

  test("the page field navigates to any thumbnail page and clamps overflow", () => {
    renderGalleryAt(host, data, ctx);

    submitJump("3");
    submitJump("99");
    submitJump("2");
    submitJump("0");

    expect(navigations).toEqual([LAST_URL, LAST_URL, BLOCK_URL]);
  });

  test("a later thumbnail page offers First and Previous back to the start", () => {
    const block: GalleryData = {
      ...data,
      url: BLOCK_URL,
      thumbPage: 2,
      thumbPageCount: 3,
      prevHref: GALLERY_URL,
      nextHref: LAST_URL,
    };
    renderGalleryAt(host, block, ctx);

    expect(pagerLinks().map((link) => link.textContent)).toEqual([
      "First",
      "Previous",
      "Next",
      "Last",
    ]);
    expect(pagerLinks().map((link) => link.getAttribute("href"))).toEqual([
      GALLERY_URL,
      GALLERY_URL,
      LAST_URL,
      LAST_URL,
    ]);
    expect(host.querySelector<HTMLInputElement>(".gallery-paging .pager-jump-input")?.value).toBe(
      "2",
    );
  });
});

/** Move the fake viewport: scroll offset, document height and viewport height in one stub. */
function stubScroll(y: number, height = 5000, viewport = 800): void {
  Object.defineProperty(window, "scrollY", { value: y, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: viewport, configurable: true });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    value: height,
    configurable: true,
  });
}

function fireScroll(): void {
  window.dispatchEvent(new Event("scroll"));
}

describe("gallery semantic anchor capture", () => {
  test("captures the first thumbnail crossing the reading line", () => {
    const captured: { provider: (() => { id: string; top: number } | null) | null } = {
      provider: null,
    };
    const capturing = viewContext({
      registerScrollAnchor: (provider) => {
        captured.provider = provider;
        return () => undefined;
      },
    });
    renderGalleryAt(host, data, capturing);

    const cells = [...host.querySelectorAll<HTMLElement>(".thumb-cell")];
    cells.forEach((cell, index) => {
      Object.defineProperty(cell, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
          bottom: index === 0 ? 50 : 300 + index * 200,
          top: index === 0 ? -100 : 200,
        }),
      });
    });

    const found = captured.provider?.();
    expect(found).toEqual({ id: String(data.thumbs[1]?.label), top: 200 });
  });
});

describe("gallery scroll arrows", () => {
  test("in infinite mode the side arrows track the ends and scroll to them", () => {
    const scrollCalls: Array<[number, number]> = [];
    Object.defineProperty(window, "scrollTo", {
      configurable: true,
      value: (x: number, y: number) => {
        scrollCalls.push([x, y]);
      },
    });
    updateSetting("galleryInfiniteScroll", true);
    stubScroll(0);
    renderGalleryAt(host, data, ctx);

    const nav = host.querySelector<HTMLElement>(".scroll-nav");
    const toTop = host.querySelector<HTMLButtonElement>(
      '.scroll-nav-btn[aria-label="Back to top"]',
    );
    const toBottom = host.querySelector<HTMLButtonElement>(
      '.scroll-nav-btn[aria-label="Go to bottom"]',
    );
    expect(nav?.hidden).toBe(false);
    expect(toTop?.hidden).toBe(true);
    expect(toBottom?.hidden).toBe(false);

    stubScroll(1000);
    fireScroll();
    expect(toTop?.hidden).toBe(false);
    expect(toBottom?.hidden).toBe(false);

    toTop?.click();
    toBottom?.click();
    expect(scrollCalls).toEqual([
      [0, 0],
      [0, 5000],
    ]);

    stubScroll(4900);
    fireScroll();
    expect(toTop?.hidden).toBe(false);
    expect(toBottom?.hidden).toBe(true);

    updateSetting("galleryInfiniteScroll", false);
    expect(nav?.hidden).toBe(true);
    updateSetting("galleryInfiniteScroll", true);
    expect(nav?.hidden).toBe(false);
    expect(toTop?.hidden).toBe(false);
  });

  test("in paged mode the side arrows stay hidden wherever the view is", () => {
    stubScroll(1000);
    renderGalleryAt(host, data, ctx);

    fireScroll();

    expect(host.querySelector<HTMLElement>(".scroll-nav")?.hidden).toBe(true);
  });
});
