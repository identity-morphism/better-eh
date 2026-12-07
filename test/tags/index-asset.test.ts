import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { decodeTagVocabulary } from "../../src/tags/index-codec";
import { TAG_NAMESPACES } from "../../src/tags/model";

const ASSET = join(import.meta.dir, "../../assets/tag-index.bin");

describe("remote tag vocabulary asset", () => {
  test("decodes every namespace of the committed binary", async () => {
    const bytes = new Uint8Array(await Bun.file(ASSET).arrayBuffer());
    const groups = decodeTagVocabulary(bytes);

    expect(groups).not.toBeNull();
    if (!groups) {
      throw new Error("expected the vocabulary asset to decode");
    }

    const known = new Set(TAG_NAMESPACES.map((namespace) => namespace.id));
    expect(groups.size).toBe(known.size);
    for (const id of groups.keys()) {
      expect(known.has(id)).toBe(true);
    }
    expect(groups.get("female")).toContain("sole female");
    expect(groups.get("language")).toContain("english");
    expect(groups.get("other")).toContain("full color");

    const total = [...groups.values()].reduce((sum, keys) => sum + keys.length, 0);
    expect(total).toBeGreaterThan(40_000);
    // A floor per large namespace catches a payload that keeps the key set but drops most tags.
    expect(groups.get("artist")?.length ?? 0).toBeGreaterThan(12_000);
    expect(groups.get("group")?.length ?? 0).toBeGreaterThan(11_000);
    expect(groups.get("character")?.length ?? 0).toBeGreaterThan(8_000);
    expect(bytes.length).toBeLessThan(600_000);
  });
});
