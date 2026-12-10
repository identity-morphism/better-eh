import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { loadTagCounts, resetTagCounts } from "../../src/tags/counts";
import { buildTagIndex, getTagIndex, resetTagIndex } from "../../src/tags/db";
import type { TagEntry, TagIndex } from "../../src/tags/db";
import type { NamespaceId } from "../../src/tags/model";
import { tagId, tagIdentity } from "../../src/tags/model";
import { encodeTagCountsText } from "../../src/tags/text-codec";

const sha12 = (body: string): string =>
  createHash("sha256").update(body).digest("hex").slice(0, 12);

/** Test-side lookup by storage id: namespace arrays are key-sorted, so find by exact key. */
function lookupOf(index: TagIndex | null | undefined): {
  get(id: string): TagEntry | undefined;
} {
  return {
    get: (id) => {
      const separator = id.indexOf("\u0000");
      if (separator < 0 || index === null || index === undefined) {
        return undefined;
      }
      const ns = id.slice(0, separator) as NamespaceId;
      const key = id.slice(separator + 1);
      return index.byNamespace.get(ns)?.find((entry) => entry.key === key);
    },
  };
}

const CACHE_KEY = "eh:tag-index:v3";
const COUNTS_KEY = "eh:tag-counts:v4";
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const RAW = {
  data: [
    { namespace: "rows", data: { female: { name: "<p>female</p>" } } },
    {
      namespace: "female",
      data: {
        Big_brevity: {},
        "big brevity": {},
        "big brother": {},
        "sole female": {},
        "small brevity": {},
      },
    },
    { namespace: "male", data: { "big dick": {}, "sole male": {} } },
    { namespace: "artist", data: { 2: {}, foo: {} } },
    { namespace: "parody", data: { 86: {} } },
    { namespace: "unknown", data: { ignored: {} } },
    { namespace: "group", data: null },
  ],
};

describe("tag index", () => {
  test("builds namespaces, normalizes keys, drops metadata and attaches popularity", () => {
    const counts = new Map([
      [tagIdentity("female", "big brevity"), 500],
      [tagIdentity("female", "big brother"), 25],
    ]);
    const index = buildTagIndex(RAW, 1234, { counts, max: 500 });

    expect(index.updated).toBe(1234);
    expect(index.byNamespace.get("female")?.map((entry) => entry.key)).toEqual([
      "big brevity",
      "big brother",
      "small brevity",
      "sole female",
    ]);
    expect(index.byNamespace.get("artist")?.map((entry) => entry.key)).toEqual(["2", "foo"]);
    expect([...index.byNamespace.keys()]).not.toContain("rows");
    expect([...index.byNamespace.keys()]).not.toContain("unknown");
    expect(lookupOf(index).get(tagId("female", "big brevity"))?.folded).toBe("big brevity");

    expect(index.maxCount).toBe(500);
    expect(lookupOf(index).get(tagId("female", "big brevity"))?.count).toBe(500);
    expect(lookupOf(index).get(tagId("female", "big brother"))?.count).toBe(25);
    expect(lookupOf(index).get(tagId("female", "sole female"))?.count).toBe(0);
  });

  test("reads the stored index and applies the cached popularity", () => {
    resetTagIndex();
    resetTagCounts();
    GM_setValue(CACHE_KEY, {
      version: 3,
      values: {
        updated: 55,
        payload: { female: ["big brother", "Big_brevity"] },
      },
    });
    GM_setValue(COUNTS_KEY, {
      version: 4,
      values: {
        updated: 1,
        payload: { [tagIdentity("female", "big brevity")]: 500 },
      },
    });

    const index = getTagIndex();

    expect(index?.updated).toBe(55);
    expect(index?.byNamespace.get("female")?.map((entry) => entry.key)).toEqual([
      "big brevity",
      "big brother",
    ]);
    expect(index?.maxCount).toBe(500);
    expect(lookupOf(index).get(tagId("female", "big brevity"))?.count).toBe(500);
  });

  test("a counts refresh reuses the namespace arrays and attaches the new counts", async () => {
    resetTagIndex();
    resetTagCounts();
    GM_setValue(CACHE_KEY, {
      version: 3,
      values: { updated: 55, payload: { female: ["big brevity", "sole female"] } },
    });
    GM_setValue(COUNTS_KEY, null);

    const index = getTagIndex();
    if (!index) {
      throw new Error("expected the stored index");
    }

    const builtAt = "2026-01-02T03:04:05.000Z";
    const bytes = gzipSync(
      encodeTagCountsText(new Map([[tagIdentity("female", "big brevity"), 800_000]]), {
        builtAt,
        sha12,
      }),
      { level: 9 },
    );
    globalThis.fetch = ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url.includes("tag-counts.txt.gz")
        ? Promise.resolve(new Response(new Blob([bytes.slice()])))
        : Promise.reject(new Error(`unexpected request: ${url}`));
    }) as typeof fetch;

    await loadTagCounts(true);

    const refreshed = getTagIndex();
    expect(refreshed).not.toBe(index);
    expect(refreshed?.maxCount).toBe(800_000);
    expect(refreshed?.byNamespace).toBe(index.byNamespace);

    const entry = lookupOf(refreshed).get(tagId("female", "big brevity"));
    expect(entry?.count).toBe(800_000);

    // The stored stamp is when the value was stored, so the TTL runs from the download: a
    // counts asset built long ago must not read as stale the moment it lands.
    const stored = GM_getValue<{ values: { updated: number } }>(COUNTS_KEY);
    expect(stored.values.updated).toBeGreaterThan(Date.parse(builtAt));
    expect(Math.abs(Date.now() - stored.values.updated)).toBeLessThan(5_000);
  });

  test("attaches each namespace its own count for a shared key", () => {
    const index = buildTagIndex(
      {
        data: [
          { namespace: "female", data: { entry: {} } },
          { namespace: "male", data: { entry: {} } },
        ],
      },
      1,
      {
        counts: new Map([
          [tagIdentity("female", "entry"), 5],
          [tagIdentity("male", "entry"), 7],
        ]),
        max: 7,
      },
    );

    expect(lookupOf(index).get(tagId("female", "entry"))?.count).toBe(5);
    expect(lookupOf(index).get(tagId("male", "entry"))?.count).toBe(7);
  });

  test("rejects malformed and empty payloads", () => {
    expect(() => buildTagIndex(null)).toThrow();
    expect(() => buildTagIndex({ data: "nope" })).toThrow();
    expect(() => buildTagIndex({ data: [] })).toThrow();
  });
});
