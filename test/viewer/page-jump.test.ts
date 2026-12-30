import { beforeEach, describe, expect, test } from "bun:test";

import { parsePageInput } from "../../src/strings";
import {
  forgetThumbPages,
  loadedThumbs,
  resetPageJumpCache,
  resolvePageHref,
  seedThumbPage,
  thumbPageAt,
} from "../../src/ui/page-jump";
import type { FetchGallery, GallerySlice } from "../../src/ui/page-jump";

const GALLERY = "https://e-hentai.org/g/987654/abcdef1234/";
const OTHER = "https://e-hentai.org/g/111/aaaa/";

/** One thumbnail page slice: labels `start..end` of `total`, as the parser would read them. */
function slice(start: number, end: number, total: number, paginated = true): GallerySlice {
  return {
    thumbs: Array.from({ length: end - start + 1 }, (_, index) => {
      const label = start + index;
      return {
        href: `https://e-hentai.org/s/hash/987654-${label}`,
        label,
        sprite: "https://img.example/sprite.jpg",
        x: 0,
        size: { width: 100, height: 140 },
        spriteCount: 1,
      };
    }),
    pageCount: total,
    thumbPageSize: end - start + 1,
    nextHref: paginated && end < total ? `${GALLERY}?p=1` : null,
  };
}

/** A fetch that serves thumbnail pages of 25 from the request's `?p=` index and records calls. */
function paginatedFetch(total: number, calls: string[]): FetchGallery {
  return (url) => {
    calls.push(url);
    const index = Number.parseInt(new URL(url).searchParams.get("p") ?? "0", 10) || 0;
    const start = index * 25 + 1;
    return Promise.resolve(slice(start, Math.min(total, start + 24), total));
  };
}

beforeEach(() => {
  resetPageJumpCache();
});

describe("parsePageInput", () => {
  test("accepts whole numbers and rejects everything else", () => {
    expect(parsePageInput("12")).toBe(12);
    expect(parsePageInput(" 400 ")).toBe(400);
    expect(parsePageInput("0")).toBe(0);
    expect(parsePageInput("")).toBeNull();
    expect(parsePageInput("abc")).toBeNull();
    expect(parsePageInput("1.5")).toBeNull();
    expect(parsePageInput("-3")).toBeNull();
    expect(parsePageInput("4x")).toBeNull();
  });
});

describe("resolvePageHref", () => {
  test("jumps within the first thumbnail page in one fetch, then reuses the cache", async () => {
    const calls: string[] = [];
    const fetchGallery = paginatedFetch(500, calls);

    expect(await resolvePageHref(GALLERY, 7, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-7",
    );
    expect(calls).toEqual([GALLERY]);

    expect(await resolvePageHref(GALLERY, 9, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-9",
    );
    expect(calls).toHaveLength(1);
  });

  test("page 400 of 500 resolves through the fetched thumbnail page, cached afterwards", async () => {
    const calls: string[] = [];
    const fetchGallery = paginatedFetch(500, calls);

    expect(await resolvePageHref(GALLERY, 400, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-400",
    );
    // Cold cache: the base document teaches the page size, then the target page is fetched.
    expect(calls).toEqual([GALLERY, `${GALLERY}?p=15`]);

    expect(await resolvePageHref(GALLERY, 399, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-399",
    );
    expect(calls).toHaveLength(2);

    expect(await resolvePageHref(GALLERY, 401, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-401",
    );
    expect(calls).toEqual([GALLERY, `${GALLERY}?p=15`, `${GALLERY}?p=16`]);
  });

  test("a single-page gallery never fetches twice and misses cleanly", async () => {
    const calls: string[] = [];
    const fetchGallery: FetchGallery = (url) => {
      calls.push(url);
      return Promise.resolve(slice(1, 5, 5, false));
    };

    expect(await resolvePageHref(GALLERY, 5, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-5",
    );
    expect(await resolvePageHref(GALLERY, 6, fetchGallery)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  test("a page missing from its fetched thumbnail page resolves null without refetching", async () => {
    const calls: string[] = [];
    const fetchGallery: FetchGallery = (url) => {
      calls.push(url);
      const index = Number.parseInt(new URL(url).searchParams.get("p") ?? "0", 10) || 0;
      // The target thumbnail page comes back short: labels 26..30 only.
      return Promise.resolve(index === 0 ? slice(1, 25, 60) : slice(26, 30, 60));
    };

    expect(await resolvePageHref(GALLERY, 30, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-30",
    );
    expect(await resolvePageHref(GALLERY, 31, fetchGallery)).toBeNull();
    expect(calls).toHaveLength(2);
  });

  test("caches are per gallery, and a failed fetch leaves the cache cold for a retry", async () => {
    const calls: string[] = [];
    let failures = 1;
    const fetchGallery: FetchGallery = (url) => {
      calls.push(url);
      if (failures > 0) {
        failures -= 1;
        return Promise.reject(new Error("offline"));
      }
      return Promise.resolve(slice(1, 5, 5, false));
    };

    await expect(resolvePageHref(GALLERY, 3, fetchGallery)).rejects.toThrow("offline");
    expect(await resolvePageHref(GALLERY, 3, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-3",
    );
    expect(calls).toHaveLength(2);

    expect(await resolvePageHref(OTHER, 3, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-3",
    );
    expect(calls).toHaveLength(3);
  });

  test("loadedThumbs returns the fetched page holding the current page", async () => {
    const calls: string[] = [];
    const fetchGallery = paginatedFetch(60, calls);

    expect(loadedThumbs(GALLERY, 3)).toEqual([]);

    await resolvePageHref(GALLERY, 40, fetchGallery);
    expect(calls).toEqual([GALLERY, `${GALLERY}?p=1`]);
    expect(loadedThumbs(GALLERY, 40).map((thumb) => thumb.label)).toEqual(
      Array.from({ length: 25 }, (_, index) => 26 + index),
    );
    expect(loadedThumbs(GALLERY, 40)[14]).toMatchObject({
      label: 40,
      href: "https://e-hentai.org/s/hash/987654-40",
      sprite: "https://img.example/sprite.jpg",
    });
    expect(loadedThumbs(GALLERY, 3).map((thumb) => thumb.label)).toEqual(
      Array.from({ length: 25 }, (_, index) => 1 + index),
    );
    // A page no loaded thumb page holds falls back to the earliest fetched page.
    expect(loadedThumbs(GALLERY, 55)[0]?.label).toBe(1);
    expect(loadedThumbs(OTHER, 3)).toEqual([]);
  });

  test("a seeded thumb page answers jumps and appends without fetching", async () => {
    const seeded = slice(26, 50, 60);
    seedThumbPage(GALLERY, 1, { thumbs: seeded.thumbs, next: `${GALLERY}?p=2` });

    expect(thumbPageAt(GALLERY, 1)).toEqual({
      thumbs: seeded.thumbs,
      next: `${GALLERY}?p=2`,
    });
    expect(thumbPageAt(GALLERY, 0)).toBeUndefined();
    expect(loadedThumbs(GALLERY, 40).map((thumb) => thumb.label)).toContain(40);

    const calls: string[] = [];
    // The seeded href answers the jump outright: page zero is never fetched to learn perPage.
    expect(await resolvePageHref(GALLERY, 40, paginatedFetch(60, calls))).toBe(
      "https://e-hentai.org/s/hash/987654-40",
    );
    expect(calls).toEqual([]);

    forgetThumbPages(GALLERY);
    expect(thumbPageAt(GALLERY, 1)).toBeUndefined();
  });

  test("only the eight most recent galleries keep thumb pages resident", () => {
    for (let index = 0; index < 9; index += 1) {
      const url = `https://e-hentai.org/g/${200000 + index}/abcdef1234/`;
      seedThumbPage(url, 0, { thumbs: slice(1, 25, 60).thumbs, next: `${url}?p=1` });
    }

    expect(thumbPageAt("https://e-hentai.org/g/200000/abcdef1234/", 0)).toBeUndefined();
    expect(thumbPageAt("https://e-hentai.org/g/200008/abcdef1234/", 0)).toBeDefined();
  });

  test("a gallery address already on a thumbnail page still starts from page one", async () => {
    const calls: string[] = [];
    const fetchGallery = paginatedFetch(60, calls);

    expect(await resolvePageHref(`${GALLERY}?p=2`, 2, fetchGallery)).toBe(
      "https://e-hentai.org/s/hash/987654-2",
    );
    expect(calls[0]).toBe(GALLERY);
  });
});
