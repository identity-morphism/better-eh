import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { tagIdentity } from "../../src/tags/model";
import { gunzipText } from "../../src/tags/tag-data";
import {
  decodeTagCountsText,
  decodeTagVocabularyText,
  encodeTagCountsText,
  encodeTagVocabularyText,
  TagCodecError,
} from "../../src/tags/text-codec";

const sha12 = (body: string): string =>
  createHash("sha256").update(body).digest("hex").slice(0, 12);
const BUILT = "2026-01-02T03:04:05.000Z";

describe("tag vocabulary text codec", () => {
  test("round-trips sorted namespaces and keys, including non-ASCII values", () => {
    const text = encodeTagVocabularyText(
      new Map<string, readonly string[]>([
        ["language", ["japanese", "english"]],
        ["female", ["entry", "big brother", "big brevity"]],
        ["artist", ["あいえ", "あいう"]],
      ]),
      { builtAt: BUILT, sha12 },
    );

    const decoded = decodeTagVocabularyText(text);
    expect([...decoded.groups.entries()]).toEqual([
      ["artist", ["あいう", "あいえ"]],
      ["female", ["big brevity", "big brother", "entry"]],
      ["language", ["english", "japanese"]],
    ]);
    expect(decoded.header.builtAt).toBe(BUILT);
    expect(decoded.header.builtMs).toBe(Date.parse(BUILT));
    const body = text.slice(text.indexOf("\n") + 1);
    expect(decoded.header.sourceSha).toBe(sha12(body));
  });

  test("rejects malformed payloads instead of guessing", () => {
    const valid = encodeTagVocabularyText(new Map([["female", ["entry"]]]), {
      builtAt: BUILT,
      sha12,
    });

    expect(() => decodeTagVocabularyText("")).toThrow(TagCodecError);
    expect(() =>
      decodeTagVocabularyText(valid.replace("#better-eh-tag-index 1", "#nope 1")),
    ).toThrow(TagCodecError);
    expect(() => decodeTagVocabularyText(`${valid}\n`)).toThrow(TagCodecError);
    expect(() =>
      decodeTagVocabularyText("#better-eh-tag-index 1 built=x source=y\nentry\n"),
    ).toThrow(TagCodecError);
    expect(() =>
      decodeTagVocabularyText(
        "#better-eh-tag-index 1 built=x source=y\n[female]\nentry\n[female]\nother\n",
      ),
    ).toThrow(TagCodecError);
    expect(() => encodeTagVocabularyText(new Map(), { sha12 })).toThrow(TagCodecError);
    expect(() => encodeTagVocabularyText(new Map([["female", []]]), { sha12 })).toThrow(
      TagCodecError,
    );
  });

  test("an unparseable built stamp reads as 0 so the asset refreshes", () => {
    const decoded = decodeTagVocabularyText(
      "#better-eh-tag-index 1 built=not-a-date source=abc\n[female]\nentry\n",
    );
    expect(decoded.header.builtMs).toBe(0);
    expect(decoded.header.sourceSha).toBe("abc");
  });
});

describe("tag counts text codec", () => {
  test("round-trips exact counts keyed by identity", () => {
    const counts = new Map<string, number>([
      [tagIdentity("language", "english"), 771_349],
      [tagIdentity("female", "big brevity"), 1_329_025],
    ]);
    const text = encodeTagCountsText(counts, { builtAt: BUILT, sha12 });

    const decoded = decodeTagCountsText(text);
    expect(decoded.snapshot.max).toBe(1_329_025);
    expect(decoded.snapshot.counts.get(tagIdentity("language", "english"))).toBe(771_349);
    expect(decoded.header.sourceSha).toBe(sha12(text.slice(text.indexOf("\n") + 1)));
  });

  test("the same folded key in two namespaces carries different counts", () => {
    const text = encodeTagCountsText(
      new Map<string, number>([
        [tagIdentity("female", "entry"), 10],
        [tagIdentity("male", "entry"), 999],
      ]),
      { builtAt: BUILT, sha12 },
    );

    const decoded = decodeTagCountsText(text);
    expect(decoded.snapshot.counts.get(tagIdentity("female", "entry"))).toBe(10);
    expect(decoded.snapshot.counts.get(tagIdentity("male", "entry"))).toBe(999);
    expect(decoded.snapshot.max).toBe(999);
  });

  test("rejects malformed lines and empty snapshots", () => {
    const header = "#better-eh-tag-counts 1 built=x source=y\n";
    expect(() => decodeTagCountsText(`${header}female\tentry\n`)).toThrow(TagCodecError);
    expect(() => decodeTagCountsText(`${header}female\tentry\t-1\n`)).toThrow(TagCodecError);
    expect(() => decodeTagCountsText(`${header}female\tentry\tmany\n`)).toThrow(TagCodecError);
    expect(() => decodeTagCountsText(header)).toThrow(TagCodecError);
    expect(() => encodeTagCountsText(new Map(), { sha12 })).toThrow(TagCodecError);
    expect(() => encodeTagCountsText(new Map([["no-separator", 5]]), { sha12 })).toThrow(
      TagCodecError,
    );
  });
});

describe("gunzipText", () => {
  test("inflates a gzipSync body back to the encoded text", async () => {
    const text = encodeTagVocabularyText(new Map([["female", ["entry"]]]), {
      builtAt: BUILT,
      sha12,
    });
    expect(await gunzipText(new Uint8Array(gzipSync(text, { level: 9 })))).toBe(text);
  });

  test("rejects a body that expands past the decompressed cap", async () => {
    // A few kilobytes on the wire, megabytes expanded: the cap must stop the inflation, not
    // merely bound the compressed size the mirror already checked.
    const bomb = gzipSync(Buffer.alloc(8 * 1024 * 1024 + 1, 0x61), { level: 9 });
    await expect(gunzipText(new Uint8Array(bomb))).rejects.toThrow("exceeds");
  });
});
