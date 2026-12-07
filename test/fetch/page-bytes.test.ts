import { describe, expect, test } from "bun:test";

import { pageImageBytes } from "../../src/fetch/page-bytes";
import type { PageData } from "../../src/types";

function page(fileInfo: string): PageData {
  return {
    viewerUrl: "https://e-hentai.org/s/hash/1-1",
    pageNum: 1,
    counterText: "1 / 1",
    galleryTitle: { leading: [], primary: "Gallery", secondary: null, trailing: [] },
    imgSrc: "https://img.example/1.jpg",
    originalHref: null,
    nextHref: null,
    prevHref: null,
    firstHref: null,
    lastHref: null,
    fileInfo,
    galleryHref: "https://e-hentai.org/g/1/abc/",
    nlToken: null,
    forumHref: null,
    searchHref: null,
  };
}

describe("pageImageBytes", () => {
  test("reads the native file size in front of the dimensions", () => {
    expect(pageImageBytes(page("1,234 KB :: 800 x 1200"))).toBe(1_234 * 1024);
    expect(pageImageBytes(page("2.5 MB :: 1280 x 1810"))).toBe(Math.round(2.5 * 1024 ** 2));
    expect(pageImageBytes(page("3 GB :: 8000 x 12000"))).toBe(3 * 1024 ** 3);
  });

  test("returns null when the info bar has no size", () => {
    expect(pageImageBytes(page(""))).toBeNull();
    expect(pageImageBytes(page("800 x 1200"))).toBeNull();
    expect(pageImageBytes(page("0 KB :: 800 x 1200"))).toBeNull();
  });
});
