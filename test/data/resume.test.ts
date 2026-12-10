import { beforeEach, describe, expect, test } from "bun:test";

import {
  clearReadingProgressForKey,
  galleryKey,
  getLibraryEntry,
  LIBRARY_LIMIT,
  libraryKey,
  liveLastPage,
  recordProgress,
  RESUME_TTL_MS,
} from "../../src/data/library";

const GALLERY = "https://e-hentai.org/g/123456/abcdef1234/";
const STORE_KEY = "eh:library:v1";

beforeEach(() => {
  GM_setValue(STORE_KEY, {});
});

function entry(pageNum: number): {
  pageUrl: string;
  pageNum: number;
  counterText: string;
} {
  return {
    pageUrl: `https://e-hentai.org/s/hash/${pageNum}`,
    pageNum,
    counterText: `${pageNum} / 50`,
  };
}

describe("reading position", () => {
  test("saves, replaces, reads, and clears a position", () => {
    recordProgress(GALLERY, entry(7));
    expect(liveLastPage(getLibraryEntry(GALLERY))?.num).toBe(7);

    recordProgress(`${GALLERY}?p=2`, entry(12));
    expect(liveLastPage(getLibraryEntry(GALLERY))?.num).toBe(12);
    expect(liveLastPage(getLibraryEntry(GALLERY))?.counter).toBe("12 / 50");

    clearReadingProgressForKey(libraryKey("123456", "abcdef1234"));
    expect(liveLastPage(getLibraryEntry(GALLERY))).toBeNull();
  });

  test("ignores invalid gallery URLs", () => {
    expect(galleryKey("https://e-hentai.org/s/hash/1-2")).toBeNull();
    recordProgress("https://e-hentai.org/s/hash/1-2", entry(1));
    expect(liveLastPage(getLibraryEntry("https://e-hentai.org/s/hash/1-2"))).toBeNull();
  });

  test("expires an old position", () => {
    const now = Date.now();
    recordProgress(GALLERY, entry(4), now);
    expect(liveLastPage(getLibraryEntry(GALLERY), now + RESUME_TTL_MS - 1)?.num).toBe(4);
    expect(liveLastPage(getLibraryEntry(GALLERY), now + RESUME_TTL_MS)).toBeNull();
  });

  test("keeps the most recent galleries within the bound", () => {
    const now = Date.now();
    for (let index = 0; index < LIBRARY_LIMIT + 8; index++) {
      recordProgress(`https://e-hentai.org/g/${index}/badc0de${index}/`, entry(index), now + index);
    }

    const newest = LIBRARY_LIMIT + 7;
    const checkAt = now + newest + 1;
    expect(liveLastPage(getLibraryEntry("https://e-hentai.org/g/0/badc0de0/"), checkAt)).toBeNull();
    expect(
      liveLastPage(getLibraryEntry(`https://e-hentai.org/g/${newest}/badc0de${newest}/`), checkAt)
        ?.num,
    ).toBe(newest);
  });

  test("tolerates a corrupt store", () => {
    GM_setValue(STORE_KEY, "not an object");
    expect(liveLastPage(getLibraryEntry(GALLERY))).toBeNull();
    recordProgress(GALLERY, entry(2));
    expect(liveLastPage(getLibraryEntry(GALLERY))?.num).toBe(2);
  });
});
