import { describe, expect, test } from "bun:test";

import { parseTagCountsCsv } from "../../scripts/update-tag-counts";
import { tagIdentity } from "../../src/tags/model";

const CSV = [
  "tag_name,len",
  "language:english,800000",
  "language:latin,50",
  "female:entry,15000",
  "male:entry,2000",
  "artist:en,115",
  "group:en,7",
  "female:Big_brevity,20000",
  "male:big brevity,5000",
  "female:Pokémon,1200",
  "unknown:thing,999999",
  "rows:female,99",
  "female:low,10",
].join("\n");

describe("tag count source", () => {
  test("filters by count, keeps small namespaces, and splits namespaces", () => {
    const counts = parseTagCountsCsv(CSV, 1000);

    expect(counts.get(tagIdentity("language", "english"))).toBe(800000);
    expect(counts.get(tagIdentity("language", "latin"))).toBe(50);
    expect(counts.get(tagIdentity("female", "entry"))).toBe(15000);
    expect(counts.get(tagIdentity("male", "entry"))).toBe(2000);
    expect(counts.get(tagIdentity("female", "big brevity"))).toBe(20000);
    expect(counts.get(tagIdentity("male", "big brevity"))).toBe(5000);
    expect(counts.get(tagIdentity("female", "pokemon"))).toBe(1200);
    expect(counts.has(tagIdentity("artist", "en"))).toBe(false);
    expect(counts.has(tagIdentity("group", "en"))).toBe(false);
    expect(counts.has(tagIdentity("female", "low"))).toBe(false);
    expect(counts.has(tagIdentity("unknown", "thing"))).toBe(false);

    expect(() => parseTagCountsCsv("tag_name,len")).toThrow();
  });
});
