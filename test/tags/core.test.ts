import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import type { NamespaceId } from "../../src/tags/model";
import { TAG_NAMESPACES, tagId } from "../../src/tags/model";
import { getTagIndex, loadTagIndex, resetTagCounts, resetTagIndex } from "../../src/tags/tag-data";
import type { TagEntry, TagIndex } from "../../src/tags/tag-data";
import { encodeTagVocabularyText } from "../../src/tags/text-codec";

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

const originalFetch = globalThis.fetch;
const CACHE_KEY = "eh:tag-index:v3";
const COUNTS_KEY = "eh:tag-counts:v4";

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

beforeEach(() => {
  GM_setValue(CACHE_KEY, null);
  GM_setValue(COUNTS_KEY, null);
  resetTagIndex();
  resetTagCounts();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("core tag vocabulary", () => {
  test("embeds every namespace with the popularity the slice was chosen by", () => {
    const index = getTagIndex();

    expect(index).not.toBeNull();
    if (!index) {
      throw new Error("expected the embedded vocabulary to decode");
    }
    for (const namespace of TAG_NAMESPACES) {
      expect(index.byNamespace.has(namespace.id)).toBe(true);
    }
    const keysOf = (id: NamespaceId): readonly string[] | undefined =>
      index.byNamespace.get(id)?.map((entry) => entry.key);
    expect(keysOf("language")).toContain("english");
    expect(keysOf("female")).toContain("sole female");

    expect(index.maxCount).toBeGreaterThan(100_000);
    expect(index.entries.filter((entry) => entry.count > 0).length).toBeGreaterThan(500);
    expect(index.entries.length).toBeGreaterThan(1_000);
    for (const entries of index.byNamespace.values()) {
      expect(entries.length).toBeLessThanOrEqual(200);
    }
  });

  test("serves the core with empty storage without touching the network", () => {
    let requests = 0;
    globalThis.fetch = (() => {
      requests++;
      return Promise.reject(new Error("offline"));
    }) as unknown as typeof fetch;

    const index = getTagIndex();

    expect(requests).toBe(0);
    // First-run suggestions rank with the same popularity the core was selected by.
    expect(lookupOf(index).get(tagId("language", "english"))?.count).toBeGreaterThan(100_000);
    expect(lookupOf(index).get(tagId("female", "sole female"))?.count).toBeGreaterThan(100_000);
  });

  test("serves the core while the download is pending and after it fails", async () => {
    const pending = Promise.withResolvers<Response>();
    let indexRequests = 0;
    globalThis.fetch = ((input: RequestInfo | URL) => {
      if (!requestUrl(input).includes("tag-index.txt.gz")) {
        return Promise.reject(new Error("counts unavailable"));
      }
      indexRequests++;
      return pending.promise;
    }) as typeof fetch;

    const index = await loadTagIndex(false);

    expect(indexRequests).toBe(1);
    expect(lookupOf(index).get(tagId("language", "english"))).toBeDefined();

    pending.reject(new Error("offline"));
    await pending.promise.catch(() => {});

    expect(lookupOf(getTagIndex()).get(tagId("language", "english"))).toBeDefined();
  });

  test("a successful download replaces the core and survives a reset", async () => {
    const builtAt = "2026-01-02T03:04:05.000Z";
    const bytes = gzipSync(
      encodeTagVocabularyText(new Map([["female", ["downloaded tag"]]]), { builtAt, sha12 }),
      { level: 9 },
    );
    globalThis.fetch = ((input: RequestInfo | URL) => {
      if (requestUrl(input).includes("tag-index.txt.gz")) {
        return Promise.resolve(new Response(new Blob([bytes.slice()])));
      }
      return Promise.reject(new Error("counts unavailable"));
    }) as typeof fetch;

    const downloaded = await loadTagIndex(true);
    expect(lookupOf(downloaded).get(tagId("female", "downloaded tag"))).toBeDefined();

    const current = getTagIndex();
    expect(lookupOf(current).get(tagId("female", "downloaded tag"))).toBeDefined();
    expect(lookupOf(current).get(tagId("language", "english"))).toBeUndefined();

    // Resetting forgets the cached full index, but the embedded core stays available.
    GM_setValue(CACHE_KEY, null);
    resetTagIndex();
    const fallback = getTagIndex();
    expect(lookupOf(fallback).get(tagId("language", "english"))).toBeDefined();
    expect(lookupOf(fallback).get(tagId("female", "downloaded tag"))).toBeUndefined();
  });
});
