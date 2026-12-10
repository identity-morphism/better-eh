import { beforeEach, describe, expect, test } from "bun:test";

import {
  clearLibrary,
  clearResume,
  continueReading,
  getLibraryEntry,
  getResume,
  LIBRARY_LIMIT,
  libraryKey,
  parseCounterTotal,
  progressRatio,
  recordProgress,
  rememberGallery,
  RESUME_TTL_MS,
  saveResume,
  snapshot,
  subscribeLibrary,
} from "../../src/data/library";
import { storedValue } from "../setup";

const LIBRARY_KEY = "eh:library:v1";
const LEGACY_KEY = "eh:resume:v1";
const GALLERY = "https://e-hentai.org/g/123456/abcdef1234/";
const OTHER = "https://e-hentai.org/g/222/bbbbbbbbb/";

beforeEach(() => {
  GM_setValue(LIBRARY_KEY, {});
  GM_setValue(LEGACY_KEY, {});
});

function page(
  pageNum: number,
  total = 50,
): {
  pageUrl: string;
  pageNum: number;
  counterText: string;
} {
  return {
    pageUrl: `https://e-hentai.org/s/hash/${pageNum}`,
    pageNum,
    counterText: `${pageNum} / ${total}`,
  };
}

describe("library store", () => {
  test("records progress with title and a page count parsed from the counter", () => {
    recordProgress(GALLERY, { ...page(7), title: "Alpha" });
    const entry = getLibraryEntry(GALLERY);
    expect(entry?.title).toBe("Alpha");
    expect(entry?.pageCount).toBe(50);
    expect(entry?.lastPage?.num).toBe(7);
    expect(entry?.lastReadAt).toBe(entry?.lastPage?.at);
    expect(getResume(GALLERY)?.pageNum).toBe(7);
  });

  test("snapshot reads every entry once, keyed by gallery identity", () => {
    saveResume(GALLERY, page(3));
    saveResume(OTHER, page(9));
    const snap = snapshot();
    expect(snap.get(libraryKey("123456", "abcdef1234"))?.lastPage?.num).toBe(3);
    expect(snap.get(libraryKey("222", "bbbbbbbbb"))?.lastPage?.num).toBe(9);
    expect(snap.size).toBe(2);
  });

  test("snapshot entries are copies: mutating one does not rewrite the store", () => {
    saveResume(GALLERY, page(4));
    const snap = snapshot();
    const entry = snap.get(libraryKey("123456", "abcdef1234"));
    if (entry?.lastPage !== undefined) {
      entry.lastPage.num = 99;
    }
    expect(getResume(GALLERY)?.pageNum).toBe(4);
  });

  test("rememberGallery keeps metadata without inventing a resume position", () => {
    rememberGallery(GALLERY, { title: "Alpha", cover: "https://img.example/x.jpg", pageCount: 12 });
    expect(getResume(GALLERY)).toBeNull();
    recordProgress(GALLERY, page(2, 12));
    rememberGallery(GALLERY, { title: "Alpha II" });
    const entry = getLibraryEntry(GALLERY);
    expect(entry?.title).toBe("Alpha II");
    expect(entry?.cover).toBe("https://img.example/x.jpg");
    expect(entry?.pageCount).toBe(12);
    expect(entry?.lastPage?.num).toBe(2);
  });

  test("the resume window derives from lastReadAt, not from the record's age", () => {
    const now = Date.now();
    recordProgress(GALLERY, page(5), now);
    rememberGallery(GALLERY, { title: "Alpha" }, now + RESUME_TTL_MS + 1);
    // The record is still in the library, but its saved page has left the resume window.
    expect(getLibraryEntry(GALLERY)?.title).toBe("Alpha");
    expect(getResume(GALLERY, now + RESUME_TTL_MS)).toBeNull();
    expect(continueReading(now + RESUME_TTL_MS)).toEqual([]);
  });

  test("continueReading is newest first and skips expired or unread entries", () => {
    const now = Date.now();
    recordProgress(GALLERY, page(3), now);
    recordProgress(OTHER, page(9), now + 1000);
    rememberGallery("https://e-hentai.org/g/333/ccccccccc/", { title: "Unread" }, now + 2000);
    saveResume("https://e-hentai.org/g/444/ddddddddd/", page(1), now - RESUME_TTL_MS - 1);

    const reading = continueReading(now + 2000);
    expect(reading.map((entry) => entry.gid)).toEqual(["222", "123456"]);
  });

  test("the bound is the library's own, above the old resume cap", () => {
    const now = Date.now();
    for (let index = 0; index < LIBRARY_LIMIT + 5; index++) {
      recordProgress(
        `https://e-hentai.org/g/${index}/badc0de${index}/`,
        page(index % 50),
        now + index,
      );
    }
    expect(snapshot().size).toBe(LIBRARY_LIMIT);
    expect(getLibraryEntry("https://e-hentai.org/g/0/badc0de0/")).toBeNull();
    expect(
      getLibraryEntry(`https://e-hentai.org/g/${LIBRARY_LIMIT + 4}/badc0de${LIBRARY_LIMIT + 4}/`),
    ).not.toBeNull();
  });

  test("clearing a resume drops the page but keeps a queued record", () => {
    const now = Date.now();
    GM_setValue(LIBRARY_KEY, {
      [libraryKey("123456", "abcdef1234")]: {
        gid: "123456",
        token: "abcdef1234",
        firstSeenAt: now,
        queuedAt: now,
        lastPage: { url: "https://e-hentai.org/s/hash/7", num: 7, counter: "7 / 50", at: now },
        lastReadAt: now,
      },
    });
    clearResume(GALLERY);
    expect(getResume(GALLERY)).toBeNull();
    expect(getLibraryEntry(GALLERY)?.queuedAt).toBe(now);

    clearLibrary();
    expect(snapshot().size).toBe(0);
  });

  test("corrupt entries are dropped, valid neighbours survive", () => {
    GM_setValue(LIBRARY_KEY, {
      "123456/abcdef1234": { gid: "123456", token: "abcdef1234", firstSeenAt: "soon" },
      "222/bbbbbbbbb": "not an entry",
      "333/ccccccccc": {
        token: "ccccccccc",
        firstSeenAt: 5,
        lastPage: { url: "https://e-hentai.org/s/hash/1", num: 1, counter: 42, at: 5 },
      },
    });
    expect(snapshot().size).toBe(0);
    recordProgress(GALLERY, page(2));
    expect(getResume(GALLERY)?.pageNum).toBe(2);
  });

  test("a viewer counter refreshes an inferred page total that metadata cannot shrink", () => {
    // 25 is the parser's thumbnail-count fallback when no Length row exists.
    rememberGallery(GALLERY, { title: "Alpha", pageCount: 25 });
    recordProgress(GALLERY, {
      pageUrl: "https://e-hentai.org/s/hash/26",
      pageNum: 26,
      counterText: "26 / 60",
    });
    expect(getLibraryEntry(GALLERY)?.pageCount).toBe(60);

    rememberGallery(GALLERY, { pageCount: 25 });
    expect(getLibraryEntry(GALLERY)?.pageCount).toBe(60);

    recordProgress(GALLERY, {
      pageUrl: "https://e-hentai.org/s/hash/27",
      pageNum: 27,
      counterText: "27",
    });
    expect(getLibraryEntry(GALLERY)?.pageCount).toBe(60);
  });

  test("clearing progress notifies subscribers until unsubscribed", () => {
    let calls = 0;
    const unsubscribe = subscribeLibrary(() => {
      calls += 1;
    });
    saveResume(GALLERY, page(3));
    expect(calls).toBe(0);

    clearResume(GALLERY);
    expect(calls).toBe(1);

    unsubscribe();
    saveResume(GALLERY, page(4));
    clearLibrary();
    expect(calls).toBe(1);
  });

  test("progressRatio clamps to the page total and needs one", () => {
    recordProgress(GALLERY, page(25, 50));
    const entry = getLibraryEntry(GALLERY);
    expect(entry !== null && progressRatio(entry)).toBe(0.5);

    recordProgress(GALLERY, page(60, 50));
    const pastEnd = getLibraryEntry(GALLERY);
    expect(pastEnd !== null && progressRatio(pastEnd)).toBe(1);

    rememberGallery(OTHER, { title: "No pages read" });
    const unread = getLibraryEntry(OTHER);
    expect(unread !== null && progressRatio(unread, 10)).toBeNull();

    expect(parseCounterTotal("12 / 1,234")).toBe(1234);
    expect(parseCounterTotal("12")).toBeNull();
  });
});

describe("legacy resume migration", () => {
  test("migrates eh:resume:v1 on first read and removes the old key", () => {
    const savedAt = Date.now() - 1000;
    GM_setValue(LEGACY_KEY, {
      "123456/abcdef1234": {
        pageUrl: "https://e-hentai.org/s/hash/17-7",
        pageNum: 17,
        counterText: "17 / 42",
        savedAt,
      },
      "999/junk": { pageUrl: "", pageNum: "x", counterText: 3, savedAt: "y" },
    });

    expect(getResume(GALLERY)?.pageNum).toBe(17);
    expect(getLibraryEntry(GALLERY)?.pageCount).toBe(42);
    expect(storedValue(LEGACY_KEY)).toBeNull();

    // A second read now comes from the library store alone.
    expect(snapshot().get(libraryKey("123456", "abcdef1234"))?.lastPage?.num).toBe(17);
    expect(snapshot().size).toBe(1);
  });

  test("a refused library write keeps the legacy key for the next read", () => {
    const savedAt = Date.now() - 1000;
    GM_setValue(LEGACY_KEY, {
      "123456/abcdef1234": {
        pageUrl: "https://e-hentai.org/s/hash/17-7",
        pageNum: 17,
        counterText: "17 / 42",
        savedAt,
      },
    });
    const realSetValue = globalThis.GM_setValue;
    Object.assign(globalThis, {
      GM_setValue: (key: string, value: Parameters<typeof realSetValue>[1]) => {
        if (key !== LIBRARY_KEY) {
          realSetValue(key, value);
        }
      },
    });
    try {
      // The migration still answers this read from the merged records…
      expect(getResume(GALLERY)?.pageNum).toBe(17);
      // …but nothing was proven persisted, so the only copy is not deleted.
      expect(storedValue(LEGACY_KEY)).not.toBeNull();
    } finally {
      Object.assign(globalThis, { GM_setValue: realSetValue });
    }

    expect(getResume(GALLERY)?.pageNum).toBe(17);
    expect(storedValue(LEGACY_KEY)).toBeNull();
  });

  test("migration never rewinds a newer library record", () => {
    const now = Date.now();
    recordProgress(GALLERY, page(30), now);
    GM_setValue(LEGACY_KEY, {
      "123456/abcdef1234": {
        pageUrl: "https://e-hentai.org/s/hash/17-7",
        pageNum: 17,
        counterText: "17 / 42",
        savedAt: now - 60_000,
      },
    });

    expect(getResume(GALLERY)?.pageNum).toBe(30);
  });
});
