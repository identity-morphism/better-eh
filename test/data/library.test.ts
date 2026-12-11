import { beforeEach, describe, expect, test } from "bun:test";

import {
  clearLibrary,
  clearReadingProgressForKey,
  continueReading,
  getLibraryEntry,
  isFinished,
  LIBRARY_LIMIT,
  libraryKey,
  liveLastPage,
  markWatchedSeen,
  mergeLibraryEntries,
  progressRatio,
  readingState,
  readLater,
  recordProgress,
  rememberGalleries,
  rememberGallery,
  resetLibraryCache,
  RESUME_TTL_MS,
  setQueued,
  snapshot,
  subscribeLibrary,
  watchedSeenAt,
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
    clearReadingProgressForKey(libraryKey("123456", "abcdef1234"));
    expect(liveLastPage(getLibraryEntry(GALLERY))).toBeNull();
    // Clearing progress keeps the record's metadata; only clearLibrary forgets it whole.
    expect(getLibraryEntry(GALLERY)?.firstSeenAt).toBe(now);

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

    clearReadingProgressForKey(libraryKey("123456", "abcdef1234"));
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

  test("readingState reports none, reading and finished without re-deriving", () => {
    expect(readingState(null).kind).toBe("none");

    const now = Date.now();
    recordProgress(GALLERY, page(25, 50), now);
    const reading = readingState(getLibraryEntry(GALLERY), null, now);
    expect(reading.kind).toBe("reading");
    if (reading.kind === "reading") {
      expect(reading.total).toBe(50);
      expect(reading.ratio).toBe(0.5);
    }

    recordProgress(GALLERY, page(50, 50), now);
    expect(readingState(getLibraryEntry(GALLERY), null, now).kind).toBe("finished");

    // An expired resume is none even at the last page: liveness is decided once, inside.
    expect(readingState(getLibraryEntry(GALLERY), null, now + RESUME_TTL_MS).kind).toBe("none");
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

describe("library finished state and read-later queue", () => {
  test("isFinished compares the saved page with the known total", () => {
    recordProgress(GALLERY, page(50), 1000);
    const entry = getLibraryEntry(GALLERY);
    expect(isFinished(entry)).toBe(true);
    expect(isFinished(entry, 80)).toBe(true);

    recordProgress(GALLERY, page(49), 2000);
    expect(isFinished(getLibraryEntry(GALLERY))).toBe(false);
    expect(isFinished(null)).toBe(false);
    expect(isFinished({ gid: "1", token: "t", firstSeenAt: 0 })).toBe(false);
  });

  test("continueReading leaves finished galleries behind", () => {
    recordProgress(GALLERY, page(50), 1000);
    recordProgress(OTHER, page(3), 2000);
    expect(continueReading(3000).map((entry) => entry.gid)).toEqual(["222"]);
  });

  test("queueing an unseen gallery starts its record; dequeueing removes only the stamp", () => {
    setQueued(GALLERY, true, 5000);
    expect(getLibraryEntry(GALLERY)).toMatchObject({ gid: "123456", queuedAt: 5000 });
    expect(readLater().map((entry) => entry.gid)).toEqual(["123456"]);

    setQueued(GALLERY, false, 6000);
    expect(getLibraryEntry(GALLERY)?.queuedAt).toBeUndefined();
    expect(readLater()).toEqual([]);
  });

  test("readLater orders newest first and drops finished galleries", () => {
    setQueued(GALLERY, true, 1000);
    setQueued(OTHER, true, 2000);
    expect(readLater().map((entry) => entry.gid)).toEqual(["222", "123456"]);

    recordProgress(OTHER, page(50), 3000);
    expect(readLater().map((entry) => entry.gid)).toEqual(["123456"]);
  });

  test("clearing reading progress keeps the queue stamp and metadata", () => {
    recordProgress(GALLERY, { ...page(7), title: "Alpha" }, 1000);
    setQueued(GALLERY, true, 2000);
    clearReadingProgressForKey(libraryKey("123456", "abcdef1234"));

    const entry = getLibraryEntry(GALLERY);
    expect(entry?.lastPage).toBeUndefined();
    expect(entry?.lastReadAt).toBeUndefined();
    expect(entry?.queuedAt).toBe(2000);
    expect(entry?.title).toBe("Alpha");
    expect(readLater().map((queued) => queued.gid)).toEqual(["123456"]);
  });

  test("a stored queue stamp survives salvage only when it is a positive number", () => {
    GM_setValue(LIBRARY_KEY, {
      version: 1,
      values: {
        "1/a1": { gid: "1", token: "a1", firstSeenAt: 10, queuedAt: 20 },
        "2/b2": { gid: "2", token: "b2", firstSeenAt: 10, queuedAt: "soon" },
        "3/c3": { gid: "3", token: "c3", firstSeenAt: 10, queuedAt: -5 },
      },
    });
    resetLibraryCache();
    expect(getLibraryEntry("https://e-hentai.org/g/1/a1/")?.queuedAt).toBe(20);
    expect(getLibraryEntry("https://e-hentai.org/g/2/b2/")?.queuedAt).toBeUndefined();
    expect(getLibraryEntry("https://e-hentai.org/g/3/c3/")?.queuedAt).toBeUndefined();
  });
});

describe("library batch remembering and backup merge", () => {
  test("rememberGalleries records a listing in one pass and never shrinks a page total", () => {
    rememberGalleries(
      [
        {
          href: GALLERY,
          meta: { title: "Alpha", cover: "https://img.example/a.jpg", pageCount: 12 },
        },
        { href: OTHER, meta: { title: "Beta" } },
        { href: "not a gallery", meta: { title: "Nope" } },
      ],
      1000,
    );
    expect(getLibraryEntry(GALLERY)).toMatchObject({
      title: "Alpha",
      pageCount: 12,
      firstSeenAt: 1000,
    });
    expect(getLibraryEntry(OTHER)?.title).toBe("Beta");

    rememberGalleries([{ href: GALLERY, meta: { title: "Alpha", pageCount: 4 } }], 2000);
    const entry = getLibraryEntry(GALLERY);
    expect(entry?.pageCount).toBe(12);
    expect(entry?.firstSeenAt).toBe(1000);
  });

  test("mergeLibraryEntries adds new records, prefers the later activity, and keeps the queue", () => {
    recordProgress(GALLERY, { ...page(3), title: "Local" }, 5000);
    setQueued(GALLERY, true, 4000);

    const result = mergeLibraryEntries(
      [
        // Older than the local record, but queued there: the stamp survives, the title does not.
        {
          gid: "123456",
          token: "abcdef1234",
          firstSeenAt: 100,
          lastReadAt: 1000,
          title: "Remote",
          queuedAt: 9000,
        },
        { gid: "222", token: "bbbbbbbbb", firstSeenAt: 100, title: "Added" },
        { gid: "222", token: "bbbbbbbbb", firstSeenAt: "junk" },
        "not an entry",
      ],
      10000,
    );

    expect(result).toEqual({ added: 1, updated: 1, skipped: 2 });
    const local = getLibraryEntry(GALLERY);
    expect(local?.title).toBe("Local");
    expect(local?.queuedAt).toBe(9000);
    expect(getLibraryEntry(OTHER)?.title).toBe("Added");
  });

  test("mergeLibraryEntries takes the incoming record when it was touched later", () => {
    recordProgress(GALLERY, { ...page(3), title: "Local" }, 1000);
    const result = mergeLibraryEntries(
      [
        {
          gid: "123456",
          token: "abcdef1234",
          firstSeenAt: 100,
          lastReadAt: 9000,
          title: "Remote",
          lastPage: { url: "https://e-hentai.org/s/hash/9-1", num: 9, counter: "9 / 50", at: 9000 },
        },
      ],
      10000,
    );
    expect(result.updated).toBe(1);
    expect(getLibraryEntry(GALLERY)?.title).toBe("Remote");
    expect(getLibraryEntry(GALLERY)?.lastPage?.num).toBe(9);
  });
});

describe("watched seen stamp", () => {
  const WATCHED_KEY = "eh:watched-seen:v1";

  beforeEach(() => {
    GM_setValue(WATCHED_KEY, {});
  });

  test("starts at zero and only moves forward", () => {
    expect(watchedSeenAt()).toBe(0);

    markWatchedSeen(5000);
    expect(watchedSeenAt()).toBe(5000);

    markWatchedSeen(4000);
    expect(watchedSeenAt()).toBe(5000);

    markWatchedSeen(6000);
    expect(watchedSeenAt()).toBe(6000);
  });

  test("reads a stored envelope and falls back to zero on junk", () => {
    GM_setValue(WATCHED_KEY, { version: 1, values: 1234 });
    expect(watchedSeenAt()).toBe(1234);

    GM_setValue(WATCHED_KEY, { version: 1, values: "soon" });
    expect(watchedSeenAt()).toBe(0);

    GM_setValue(WATCHED_KEY, { version: 99, values: 1234 });
    expect(watchedSeenAt()).toBe(0);
  });
});
