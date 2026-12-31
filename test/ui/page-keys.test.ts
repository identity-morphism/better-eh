import { beforeEach, describe, expect, test } from "bun:test";

import { recordProgress } from "../../src/data/library";
import { updateSetting } from "../../src/settings";
import type { GalleryData } from "../../src/types";
import type { ViewContext } from "../../src/views/context";
import { viewContext } from "./dom";
import { GALLERY_URL, mountGallery, renderGalleryAt } from "./gallery-harness";

/** The fixture gallery's second thumbnail page. */
const BLOCK_URL = "https://e-hentai.org/g/123456/abcdef1234/?p=1";

let host: HTMLElement;
let data: GalleryData;
let navigations: string[];
let ctx: ViewContext;

/** A keydown the shared handler reads: the test DOM has no KeyboardEvent constructor. */
function press(key: string, target: EventTarget = document): void {
  const event = new Event("keydown", { bubbles: true, cancelable: true });
  Object.assign(event, { key, ctrlKey: false, metaKey: false, altKey: false });
  target.dispatchEvent(event);
}

function save(pageNum: number): void {
  recordProgress(GALLERY_URL, {
    pageUrl: `https://e-hentai.org/s/hash/${pageNum}-7`,
    pageNum,
    counterText: `${pageNum} / 60`,
  });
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

describe("gallery page keys", () => {
  test("turning forward follows the pager's own next link", () => {
    const next = data.nextHref;
    if (next === null) {
      throw new Error("expected the fixture gallery to link its next page");
    }
    renderGalleryAt(host, data, ctx);

    press("D");

    expect(navigations).toEqual([next]);
  });

  test("turning back follows the pager's previous link", () => {
    const block: GalleryData = {
      ...data,
      url: BLOCK_URL,
      prevHref: GALLERY_URL,
    };
    renderGalleryAt(host, block, ctx);

    press("ArrowLeft");

    expect(navigations).toEqual([GALLERY_URL]);
  });

  test("the first page has nothing to turn back to", () => {
    renderGalleryAt(host, data, ctx);

    press("ArrowLeft");

    expect(navigations).toEqual([]);
  });

  test("the reader key resumes the saved page", () => {
    save(17);
    renderGalleryAt(host, data, ctx);

    press("F");

    expect(navigations).toEqual(["https://e-hentai.org/s/hash/17-7"]);
  });

  test("the reader key opens the block on screen when nothing is saved", () => {
    // A later thumbnail page's primary control only offers "Start from page 1"; the key reads here.
    const block: GalleryData = { ...data, url: BLOCK_URL, prevHref: GALLERY_URL };
    const first = block.thumbs[0]?.href;
    if (first === undefined || first === null) {
      throw new Error("expected the fixture gallery to have thumbnails");
    }
    renderGalleryAt(host, block, ctx);

    press("F");

    expect(navigations).toEqual([first]);
  });

  test("the reader key opens the first page when nothing is saved", () => {
    const first = data.thumbs[0]?.href;
    if (first === undefined || first === null) {
      throw new Error("expected the fixture gallery to have thumbnails");
    }
    renderGalleryAt(host, data, ctx);

    press("F");

    expect(navigations).toEqual([first]);
  });

  test("typing in the page field is not a page turn", () => {
    renderGalleryAt(host, data, ctx);
    const field = host.querySelector<HTMLInputElement>(".pager-jump-input");

    if (field !== null) {
      press("D", field);
    }

    expect(navigations).toEqual([]);
  });

  test("infinite mode appends instead of navigating", async () => {
    updateSetting("galleryInfiniteScroll", true);
    const next = data.nextHref;
    if (next === null) {
      throw new Error("expected the fixture gallery to link its next page");
    }
    const requested: string[] = [];
    renderGalleryAt(host, data, ctx, {
      pageSource: (url) => {
        requested.push(url);
        return Promise.resolve({ items: [], next: null });
      },
    });

    press("D");
    await Bun.sleep(20);

    expect(navigations).toEqual([]);
    expect(requested).toEqual([next]);
  });
});
