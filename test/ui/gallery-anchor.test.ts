import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { HTMLElement as LinkedomElement } from "linkedom";

import { setGalleryAnchor, takeGalleryAnchor } from "../../src/gallery-anchor";
import { updateSetting } from "../../src/settings";
import type { GalleryData, GalleryThumb } from "../../src/types";
import type { ViewContext } from "../../src/views/context";
import { deferred, flushMicrotasks, until } from "./async";
import { viewContext } from "./dom";
import { installFrameQueue } from "./frames";
import type { FrameQueue } from "./frames";
import { GALLERY_URL, mountGallery, renderGalleryAt } from "./gallery-harness";
import { installTestObservers } from "./observers";

/** The fixture gallery's second thumbnail page: 25 thumbs a page, pages 26–50. */
const BLOCK_URL = "https://e-hentai.org/g/123456/abcdef1234/?p=1";
const TARGET_URL = "https://e-hentai.org/g/123456/abcdef1234/?p=2";
const OTHER_URL = "https://e-hentai.org/g/999999/abcdef1234/";

function thumbs(from: number, to: number): GalleryThumb[] {
  const out: GalleryThumb[] = [];
  for (let label = from; label <= to; label += 1) {
    out.push({
      href: `https://e-hentai.org/s/hash/123456-${label}`,
      label,
      sprite: "https://img.example/sprite.jpg",
      x: 0,
      size: { width: 100, height: 100 },
      spriteCount: 1,
    });
  }
  return out;
}

let host: HTMLElement;
let data: GalleryData;
let frames: FrameQueue;
let scrolled: HTMLElement[];
let navigations: Array<{ url: string; options?: unknown }>;
let cancels: number;
let ctx: ViewContext;

async function drainFrames(): Promise<void> {
  for (let turn = 0; turn < 12; turn += 1) {
    frames.run();
    await flushMicrotasks(6);
  }
}

beforeEach(async () => {
  const mounted = await mountGallery();
  ({ host, data } = mounted);
  installTestObservers();
  frames = installFrameQueue();
  scrolled = [];
  navigations = [];
  cancels = 0;
  ctx = viewContext({
    navigate: (url, options) => {
      navigations.push({ url, options });
    },
    cancelScrollRestore: () => {
      cancels += 1;
    },
  });
  Object.assign(LinkedomElement.prototype as unknown as object, {
    scrollIntoView(this: HTMLElement) {
      scrolled.push(this);
    },
  });
  updateSetting("galleryInfiniteScroll", false);
});

afterEach(() => {
  frames.restore();
});

describe("gallery anchor from the reader", () => {
  test("in paged mode it replaces the address with the block holding the left page", async () => {
    setGalleryAnchor(GALLERY_URL, { kind: "reader-exit", pageNum: 30 });
    renderGalleryAt(host, data, ctx);

    expect(navigations).toEqual([{ url: BLOCK_URL, options: { replace: true } }]);
    expect(scrolled).toEqual([]);
    expect(takeGalleryAnchor(GALLERY_URL)).toEqual({ kind: "paged-remount", pageNum: 30 });
    expect(cancels).toBe(1);
    await drainFrames();
    expect(scrolled).toEqual([]);
  });

  test("the forced remount scrolls the block's first thumbnail into view", async () => {
    const block: GalleryData = {
      ...data,
      url: BLOCK_URL,
      thumbs: thumbs(26, 50),
      pageRange: { start: 26, end: 50, total: 60, suffix: "" },
      prevHref: GALLERY_URL,
      nextHref: "https://e-hentai.org/g/123456/abcdef1234/?p=2",
    };
    setGalleryAnchor(GALLERY_URL, { kind: "paged-remount", pageNum: 30 });
    renderGalleryAt(host, block, ctx);
    await drainFrames();

    expect(navigations).toEqual([]);
    expect(scrolled.map((node) => node.dataset.page)).toEqual(["26"]);
    expect(takeGalleryAnchor(GALLERY_URL)).toBeNull();
    expect(cancels).toBe(1);
  });

  test("in infinite mode it appends pages until the block exists, then scrolls to it", async () => {
    updateSetting("galleryInfiniteScroll", true);
    setGalleryAnchor(GALLERY_URL, { kind: "reader-exit", pageNum: 30 });
    renderGalleryAt(host, data, ctx, {
      pageSource: (url) =>
        Promise.resolve(
          url === BLOCK_URL
            ? { items: thumbs(26, 50), next: "https://e-hentai.org/g/123456/abcdef1234/?p=2" }
            : { items: thumbs(51, 60), next: null },
        ),
    });
    for (let turn = 0; turn < 20 && scrolled.length === 0; turn += 1) {
      frames.run();
      await flushMicrotasks(6);
    }
    await drainFrames();

    expect(navigations).toEqual([]);
    expect(host.querySelectorAll(".thumb-cell")).toHaveLength(data.thumbs.length + 25);
    expect(scrolled.map((node) => node.dataset.page)).toEqual(["26"]);
    expect(host.textContent).toContain("Page 50");
    expect(takeGalleryAnchor(GALLERY_URL)).toBeNull();
    expect(cancels).toBe(1);
  });

  test("a distant block is fetched first behind a spacer, then backfilled in order", async () => {
    updateSetting("galleryInfiniteScroll", true);
    const target = deferred<{ items: GalleryThumb[]; next: string | null }>();
    const calls: string[] = [];
    setGalleryAnchor(GALLERY_URL, { kind: "reader-exit", pageNum: 55 });
    renderGalleryAt(host, data, ctx, {
      pageSource: (url) => {
        calls.push(url);
        if (url === TARGET_URL) {
          return target.promise;
        }
        return Promise.resolve({ items: thumbs(26, 50), next: TARGET_URL });
      },
    });

    // The target fetch starts immediately, with the spacer holding its place in the grid.
    expect(calls).toEqual([TARGET_URL]);
    expect(host.querySelector(".gallery-anchor-spacer")).not.toBeNull();
    expect(scrolled).toEqual([]);

    target.resolve({ items: thumbs(51, 60), next: null });
    await drainFrames();

    expect(calls).toEqual([TARGET_URL, BLOCK_URL]);
    expect(host.querySelector(".gallery-anchor-spacer")).toBeNull();
    expect(
      [...host.querySelectorAll<HTMLElement>(".thumb-cell")].map((cell) => cell.dataset.page),
    ).toEqual([
      ...data.thumbs.map((thumb) => String(thumb.label)),
      ...Array.from({ length: 35 }, (_, index) => String(26 + index)),
    ]);
    expect(host.querySelector(".pager-info")?.textContent).toBe("Showing 1 - 60 of 60");
    expect(scrolled.map((node) => node.dataset.page)).toEqual(["51"]);
    expect(navigations).toEqual([]);
  });

  test("user input during the target fetch abandons the landing and removes the spacer", async () => {
    updateSetting("galleryInfiniteScroll", true);
    const target = deferred<{ items: GalleryThumb[]; next: string | null }>();
    setGalleryAnchor(GALLERY_URL, { kind: "reader-exit", pageNum: 55 });
    renderGalleryAt(host, data, ctx, {
      pageSource: () => target.promise,
    });
    expect(host.querySelector(".gallery-anchor-spacer")).not.toBeNull();

    window.dispatchEvent(new Event("wheel"));
    target.resolve({ items: thumbs(51, 60), next: null });
    await drainFrames();

    expect(host.querySelector(".gallery-anchor-spacer")).toBeNull();
    expect(scrolled).toEqual([]);
    expect(navigations).toEqual([]);
  });

  test("a failed target fetch falls back to replacing to the block's paged address", async () => {
    updateSetting("galleryInfiniteScroll", true);
    setGalleryAnchor(GALLERY_URL, { kind: "reader-exit", pageNum: 55 });
    renderGalleryAt(host, data, ctx, {
      pageSource: (url) =>
        url === TARGET_URL
          ? Promise.reject(new Error("boom"))
          : Promise.resolve({ items: thumbs(26, 50), next: TARGET_URL }),
    });
    await drainFrames();

    expect(navigations).toEqual([{ url: TARGET_URL, options: { replace: true } }]);
    expect(takeGalleryAnchor(GALLERY_URL)).toEqual({ kind: "paged-remount", pageNum: 55 });
    expect(host.querySelector(".gallery-anchor-spacer")).toBeNull();
  });

  test("user input while appending abandons the landing", async () => {
    updateSetting("galleryInfiniteScroll", true);
    const gate = deferred<{ items: GalleryThumb[]; next: string | null }>();
    let calls = 0;
    setGalleryAnchor(GALLERY_URL, { kind: "reader-exit", pageNum: 30 });
    renderGalleryAt(host, data, ctx, {
      pageSource: () => {
        calls += 1;
        return gate.promise;
      },
    });
    await until(() => calls === 1);

    window.dispatchEvent(new Event("wheel"));
    gate.resolve({ items: thumbs(26, 50), next: null });
    await drainFrames();

    expect(scrolled).toEqual([]);
    expect(takeGalleryAnchor(GALLERY_URL)).toBeNull();
  });

  test("an exhausted feed gives up without navigating or scrolling", async () => {
    updateSetting("galleryInfiniteScroll", true);
    setGalleryAnchor(GALLERY_URL, { kind: "reader-exit", pageNum: 999 });
    renderGalleryAt(host, data, ctx, {
      pageSource: () => Promise.resolve({ items: [], next: null }),
    });
    await drainFrames();

    expect(navigations).toEqual([]);
    expect(scrolled).toEqual([]);
    expect(takeGalleryAnchor(GALLERY_URL)).toBeNull();
  });

  test("a page already on screen leaves the restore alone", async () => {
    setGalleryAnchor(GALLERY_URL, { kind: "reader-exit", pageNum: 5 });
    renderGalleryAt(host, data, ctx);
    await drainFrames();

    expect(navigations).toEqual([]);
    expect(scrolled).toEqual([]);
    expect(cancels).toBe(0);
    expect(takeGalleryAnchor(GALLERY_URL)).toBeNull();
  });

  test("an anchor for another gallery is dropped without touching this one", async () => {
    setGalleryAnchor(OTHER_URL, { kind: "reader-exit", pageNum: 30 });
    renderGalleryAt(host, data, ctx);
    await drainFrames();

    expect(navigations).toEqual([]);
    expect(scrolled).toEqual([]);
    expect(cancels).toBe(0);
    expect(takeGalleryAnchor(OTHER_URL)).toBeNull();
  });

  test("a forced anchor whose block never arrives gives up instead of looping", async () => {
    setGalleryAnchor(GALLERY_URL, { kind: "paged-remount", pageNum: 999 });
    renderGalleryAt(host, data, ctx);
    await drainFrames();

    expect(navigations).toEqual([]);
    expect(scrolled).toEqual([]);
    expect(takeGalleryAnchor(GALLERY_URL)).toBeNull();
  });
});
