import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

import { TAG_NAMESPACES, tagIdentity } from "../../src/tags/model";
import { decodeTagCountsText, decodeTagVocabularyText } from "../../src/tags/text-codec";

const INDEX_ASSET = join(import.meta.dir, "../../assets/tag-index.txt.gz");
const COUNTS_ASSET = join(import.meta.dir, "../../assets/tag-counts.txt.gz");

function headerSource(text: string): string {
  return text.split("\n", 1)[0]?.split("source=")[1] ?? "";
}

function bodySha(text: string): string {
  return createHash("sha256")
    .update(text.slice(text.indexOf("\n") + 1))
    .digest("hex")
    .slice(0, 12);
}

describe("remote tag vocabulary asset", () => {
  test("decodes every namespace of the committed gzipped text", async () => {
    const gzipped = new Uint8Array(await Bun.file(INDEX_ASSET).arrayBuffer());
    const text = gunzipSync(gzipped).toString("utf8");
    const { groups, header } = decodeTagVocabularyText(text);

    const known = new Set<string>(TAG_NAMESPACES.map((namespace) => namespace.id));
    expect(groups.size).toBe(known.size);
    for (const id of groups.keys()) {
      expect(known.has(id)).toBe(true);
    }
    expect(groups.get("female")).toContain("sole female");
    expect(groups.get("language")).toContain("english");
    expect(groups.get("other")).toContain("full color");

    for (const keys of groups.values()) {
      expect([...keys]).toEqual([...keys].sort());
    }

    expect(header.builtMs).toBeGreaterThan(0);
    expect(header.sourceSha).toBe(bodySha(text));
    expect(header.sourceSha).toBe(headerSource(text));

    const total = [...groups.values()].reduce((sum, keys) => sum + keys.length, 0);
    expect(total).toBeGreaterThan(40_000);
    expect(groups.get("artist")?.length ?? 0).toBeGreaterThan(12_000);
    expect(groups.get("group")?.length ?? 0).toBeGreaterThan(11_000);
    expect(groups.get("character")?.length ?? 0).toBeGreaterThan(8_000);
    expect(gzipped.length).toBeLessThan(600_000);

    // The counts snapshot joins onto this vocabulary by exact identity.
    const countsText = gunzipSync(
      new Uint8Array(await Bun.file(COUNTS_ASSET).arrayBuffer()),
    ).toString("utf8");
    const { snapshot } = decodeTagCountsText(countsText);
    let hits = 0;
    for (const [namespace, keys] of groups) {
      for (const key of keys) {
        if (snapshot.counts.has(tagIdentity(namespace, key))) {
          hits++;
        }
      }
    }
    expect(hits).toBeGreaterThan(2_000);
    expect(snapshot.counts.get(tagIdentity("language", "english"))).toBeGreaterThan(100_000);
  });
});
