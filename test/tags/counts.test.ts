import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

import { tagIdentity } from "../../src/tags/model";
import { decodeTagCountsText } from "../../src/tags/text-codec";

const ASSET = join(import.meta.dir, "../../assets/tag-counts.txt.gz");

describe("tag counts artifact", () => {
  test("decodes the committed gzipped snapshot into usable popularity", async () => {
    const gzipped = new Uint8Array(await Bun.file(ASSET).arrayBuffer());
    const text = gunzipSync(gzipped).toString("utf8");
    const { snapshot, header } = decodeTagCountsText(text);

    // The snapshot must cover the real vocabulary, not a handful of tags.
    expect(gzipped.length).toBeGreaterThan(10_000);
    expect(snapshot.counts.size).toBeGreaterThan(2_000);
    expect(snapshot.max).toBeGreaterThan(100_000);
    expect(snapshot.counts.get(tagIdentity("language", "english"))).toBeGreaterThan(100_000);
    expect(header.builtMs).toBeGreaterThan(0);
    expect(header.sourceSha).toBe(
      createHash("sha256")
        .update(text.slice(text.indexOf("\n") + 1))
        .digest("hex")
        .slice(0, 12),
    );

    // Lines are sorted by namespace then key, and a shared key appears once per namespace.
    const lines = text
      .split("\n")
      .slice(1)
      .filter((line) => line !== "");
    const rows = lines.map((line) => line.split("\t"));
    const sorted = [...rows].sort((a, b) => {
      const [aNamespace = "", aKey = ""] = a;
      const [bNamespace = "", bKey = ""] = b;
      return aNamespace === bNamespace ? (aKey < bKey ? -1 : 1) : aNamespace < bNamespace ? -1 : 1;
    });
    expect(rows).toEqual(sorted);
    const namespacesByKey = new Map<string, Set<string>>();
    for (const [namespace, key] of rows) {
      const seen = namespacesByKey.get(key ?? "") ?? new Set<string>();
      seen.add(namespace ?? "");
      namespacesByKey.set(key ?? "", seen);
    }
    expect([...namespacesByKey.values()].some((seen) => seen.size > 1)).toBe(true);
  });
});
