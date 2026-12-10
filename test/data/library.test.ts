import { beforeEach, describe, expect, test } from "bun:test";

import {
  clearLibrary,
  clearResume,
  continueReading,
  getLibraryEntry,
  LIBRARY_LIMIT,
  libraryKey,
  liveLastPage,
  progressRatio,
  recordProgress,
  rememberGallery,
  resetLibraryCache,
  RESUME_TTL_MS,
  snapshot,
  subscribeLibrary,
} from "../../src/data/library";
import { parseCounterTotal } from "../../src/parse/helpers";

const LIBRARY_KEY = "eh:library:v1";
const GALLERY = "https://e-hentai.org/g/123456/abcdef1234/";
const OTHER = "https://e-hentai.org/g/222/bbbbbbbbb/";

beforeEach(() => {
  GM_setValue(LIBRARY_KEY, {});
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
    expect(liveLastPage(getLibraryEntry(GALLERY))?.num).toBe(7);
  });

  test("snapshot reads every entry once, keyed by gallery identity", () => {
    recordProgress(GALLERY, page(3));
    recordProgress(OTHER, page(9));
    const snap = snapshot();
    expect(snap.get(libraryKey("123456", "abcdef1234"))?.lastPage?.num).toBe(3);
    expect(snap.get(libraryKey("222", "bbbbbbbbb"))?.lastPage?.num).toBe(9);
    expect(snap.size).toBe(2);
  });

  test("snapshot entries are copies: mutating one does not rewrite the store", () => {
    recordProgress(GALLERY, page(4));
    const snap = snapshot();
    const entry = snap.get(libraryKey("123456", "abcdef1234"));
    if (entry?.lastPage !== undefined) {
      entry.lastPage.num = 99;
    }
    expect(liveLastPage(getLibraryEntry(GALLERY))?.num).toBe(4);
  });

  test("rememberGallery keeps metadata without inventing a resume position", () => {
    rememberGallery(GALLERY, { title: "Alpha", cover: "https://img.example/x.jpg", pageCount: 12 });
    expect(liveLastPage(getLibraryEntry(GALLERY))).toBeNull();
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
    expect(liveLastPage(getLibraryEntry(GALLERY), now + RESUME_TTL_MS)).toBeNull();
    expect(continueReading(now + RESUME_TTL_MS)).toEqual([]);
  });

  test("continueReading is newest first and skips expired or unread entries", () => {
    const now = Date.now();
    recordProgress(GALLERY, page(3), now);
    recordProgress(OTHER, page(9), now + 1000);
    rememberGallery("https://e-hentai.org/g/333/ccccccccc/", { title: "Unread" }, now + 2000);
    recordProgress("https://e-hentai.org/g/444/ddddddddd/", page(1), now - RESUME_TTL_MS - 1);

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

  test("clearing a resume drops the whole record", () => {
    const now = Date.now();
    GM_setValue(LIBRARY_KEY, {
      version: 1,
      values: {
        [libraryKey("123456", "abcdef1234")]: {
          gid: "123456",
          token: "abcdef1234",
          firstSeenAt: now,
          lastPage: { url: "https://e-hentai.org/s/hash/7", num: 7, counter: "7 / 50", at: now },
          lastReadAt: now,
        },
      },
    });
    clearResume(GALLERY);
    expect(liveLastPage(getLibraryEntry(GALLERY))).toBeNull();
    expect(getLibraryEntry(GALLERY)).toBeNull();

    clearLibrary();
    expect(snapshot().size).toBe(0);
  });

  test("corrupt entries are dropped, valid neighbours survive", () => {
    GM_setValue(LIBRARY_KEY, {
      version: 1,
      values: {
        "123456/abcdef1234": { gid: "123456", token: "abcdef1234", firstSeenAt: "soon" },
        "222/bbbbbbbbb": "not an entry",
        "333/ccccccccc": {
          token: "ccccccccc",
          firstSeenAt: 5,
          lastPage: { url: "https://e-hentai.org/s/hash/1", num: 1, counter: 42, at: 5 },
        },
      },
    });
    expect(snapshot().size).toBe(0);
    recordProgress(GALLERY, page(2));
    expect(liveLastPage(getLibraryEntry(GALLERY))?.num).toBe(2);
  });

  test("a bad last page costs only the saved page, not the entry", () => {
    GM_setValue(LIBRARY_KEY, {
      version: 1,
      values: {
        "333/ccccccccc": {
          gid: "333",
          token: "ccccccccc",
          firstSeenAt: 5,
          title: "Kept",
          lastPage: { url: "https://e-hentai.org/s/hash/1", num: 1, counter: 42, at: 5 },
        },
      },
    });
    const entry = getLibraryEntry("https://e-hentai.org/g/333/ccccccccc/");
    expect(entry?.title).toBe("Kept");
    expect(entry?.lastPage).toBeUndefined();
    expect(liveLastPage(entry)).toBeNull();
  });

  test("an entry without a valid identity is dropped, never repaired from its key", () => {
    GM_setValue(LIBRARY_KEY, {
      version: 1,
      values: {
        "333/ccccccccc": { token: "ccccccccc", firstSeenAt: 5, title: "No gid" },
        "444/ddddddddd": { gid: "", token: "ddddddddd", firstSeenAt: 5, title: "Empty gid" },
        "555/eeeeeeeee": { gid: "555", firstSeenAt: 5, title: "No token" },
      },
    });
    expect(snapshot().size).toBe(0);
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
    recordProgress(GALLERY, page(3));
    expect(calls).toBe(0);

    clearResume(GALLERY);
    expect(calls).toBe(1);

    unsubscribe();
    recordProgress(GALLERY, page(4));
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

describe("library cache", () => {
  test("serves the parsed store until it is reset", () => {
    recordProgress(GALLERY, page(7));

    // An out-of-band storage change is invisible while the cache is warm.
    GM_setValue(LIBRARY_KEY, {});
    expect(getLibraryEntry(GALLERY)?.lastPage?.num).toBe(7);

    resetLibraryCache();
    expect(getLibraryEntry(GALLERY)).toBeNull();
  });

  test("returns copies callers cannot mutate the cache through", () => {
    recordProgress(GALLERY, page(7));

    const entry = getLibraryEntry(GALLERY);
    if (entry === null) {
      throw new Error("expected a library entry");
    }
    entry.title = "Mutated";
    if (entry.lastPage !== undefined) {
      entry.lastPage.num = 99;
    }
    const fromSnapshot = snapshot().get(libraryKey("123456", "abcdef1234"));
    if (fromSnapshot?.lastPage !== undefined) {
      fromSnapshot.lastPage.num = 42;
    }

    expect(getLibraryEntry(GALLERY)?.title).toBeUndefined();
    expect(getLibraryEntry(GALLERY)?.lastPage?.num).toBe(7);
  });

  test("eviction trims the cache with the persisted store", () => {
    const now = Date.now();
    for (let index = 0; index < LIBRARY_LIMIT + 8; index++) {
      recordProgress(`https://e-hentai.org/g/${index}/badc0de${index}/`, page(index), now + index);
    }
    expect(snapshot().size).toBe(LIBRARY_LIMIT);

    resetLibraryCache();
    expect(getLibraryEntry("https://e-hentai.org/g/0/badc0de0/")).toBeNull();
    expect(snapshot().size).toBe(LIBRARY_LIMIT);
  });
});
