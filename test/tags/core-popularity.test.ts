import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { loadTagCounts, resetTagCounts } from "../../src/tags/counts";
import { getTagIndex, onTagIndexChange, resetTagIndex } from "../../src/tags/db";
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

const originalFetch = globalThis.fetch;
const COUNTS_KEY = "eh:tag-counts:v4";
const CACHE_KEY = "eh:tag-index:v3";

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

beforeEach(() => {
  GM_setValue(COUNTS_KEY, null);
  GM_setValue(CACHE_KEY, null);
  resetTagCounts();
  resetTagIndex();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("core popularity refresh", () => {
  test("a snapshot downloaded while the core serves ranking attaches to the live index", async () => {
    expect(getTagIndex()).not.toBeNull();

    const bytes = gzipSync(
      encodeTagCountsText(new Map([[tagIdentity("language", "english"), 900_000]]), {
        builtAt: "2026-01-02T03:04:05.000Z",
        sha12,
      }),
      { level: 9 },
    );
    globalThis.fetch = ((input: RequestInfo | URL) => {
      if (requestUrl(input).includes("tag-counts.txt.gz")) {
        return Promise.resolve(new Response(new Blob([bytes.slice()])));
      }
      return Promise.reject(new Error("unexpected request"));
    }) as typeof fetch;

    let changes = 0;
    const off = onTagIndexChange(() => {
      changes += 1;
    });
    await loadTagCounts(true);
    off();

    const after = getTagIndex();
    expect(changes).toBeGreaterThan(0);
    // The snapshot's exact counts: its own maximum, not the generated core's counts.
    expect(after?.maxCount).toBe(900_000);
    const english = lookupOf(after).get(tagId("language", "english"))?.count ?? 0;
    expect(english).toBe(900_000);
  });
});
