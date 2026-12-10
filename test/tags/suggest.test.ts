import { describe, expect, test } from "bun:test";

import type { TagIndex } from "../../src/tags/db";
import { buildTagIndex } from "../../src/tags/db";
import type { NamespaceId } from "../../src/tags/model";
import { parseSearchTerms, tagId, tagIdentity } from "../../src/tags/model";
import type { SuggestResult } from "../../src/tags/suggest";
import { buildSuggestions, effectiveSign, suggestionInsertion } from "../../src/tags/suggest";
import type { TagCompletion, TagUsage } from "../../src/tags/usage";
import { COMPLETION_TTL_MS, completionId } from "../../src/tags/usage";

const INDEX: TagIndex = buildTagIndex(
  {
    data: [
      {
        namespace: "female",
        data: {
          "big brevity": {},
          "big brother": {},
          "sole female": {},
          "small brevity": {},
        },
      },
      { namespace: "male", data: { "big dick": {} } },
      { namespace: "artist", data: { "big books artist": {} } },
    ],
  },
  1,
);

/**
 * Popularity fixture: numbers are shaped like the live dataset so rank changes are realistic
 * without depending on a network download.
 */
const POPULAR: TagIndex = buildTagIndex(
  {
    data: [
      {
        namespace: "language",
        data: { chinese: {}, english: {}, japanese: {}, translated: {} },
      },
      {
        namespace: "female",
        data: { "big brevity": {}, entry: {} },
      },
      { namespace: "male", data: { "big brevity": {}, entry: {} } },
      { namespace: "artist", data: { en: {} } },
      { namespace: "group", data: { en: {}, trans: {} } },
      {
        namespace: "other",
        data: { "3d": {}, "3d imageset": {}, "ai generated": {}, replaced: {} },
      },
      { namespace: "parody", data: { "resident evil": {} } },
    ],
  },
  1,
  {
    counts: new Map([
      [tagIdentity("language", "english"), 771_349],
      [tagIdentity("language", "japanese"), 19_655],
      [tagIdentity("language", "chinese"), 366_751],
      [tagIdentity("language", "translated"), 860_429],
      [tagIdentity("female", "entry"), 16_348],
      [tagIdentity("male", "entry"), 16_348],
      [tagIdentity("female", "big brevity"), 1_324_855],
      [tagIdentity("male", "big brevity"), 1_324_855],
      [tagIdentity("artist", "en"), 122],
      [tagIdentity("group", "en"), 122],
      [tagIdentity("group", "trans"), 30],
      [tagIdentity("other", "ai generated"), 550_577],
      [tagIdentity("other", "3d"), 242_537],
      [tagIdentity("other", "3d imageset"), 26_307],
      [tagIdentity("other", "replaced"), 54_047],
      [tagIdentity("parody", "resident evil"), 13_242],
    ]),
    max: 1_324_855,
  },
);

function usageOf(entries: Array<[string, string, number]>): Map<string, TagUsage> {
  return new Map(
    entries.map(([ns, key, count]) => [tagId(ns, key), { count, lastUsed: Date.now() }]),
  );
}

function suggest(text: string, usage: ReadonlyMap<string, TagUsage> = new Map()) {
  return buildSuggestions(INDEX, text, text.length, usage, 50);
}

function popularSuggest(text: string, completions: ReadonlyMap<string, TagCompletion> = new Map()) {
  return buildSuggestions(POPULAR, text, text.length, new Map(), 50, completions);
}

function completion(
  prefix: string,
  key: string,
  lastUsed: number,
  count = 1,
  prefixNs: NamespaceId | "" = "",
  ns: NamespaceId | "" = "female",
): [string, TagCompletion] {
  return [completionId({ prefixNs, prefix, ns, key }), { count, lastUsed }];
}

function tagKeys(result: SuggestResult): string[] {
  return result.items.flatMap((item) => (item.kind === "tag" ? [item.entry.key] : []));
}

describe("suggestions", () => {
  test("merges multi-word phrases that end at the caret, inheriting namespace and sign", () => {
    const merged = suggest("cat big b");
    expect(merged.term.value).toBe("big b");
    expect(merged.term.start).toBe(4);
    expect(merged.term.end).toBe(9);
    expect(tagKeys(merged).sort()).toEqual(["big books artist", "big brevity", "big brother"]);

    const female = suggest("female:big b");
    expect(female.term.ns?.id).toBe("female");
    expect(female.term.start).toBe(0);
    expect(tagKeys(female).sort()).toEqual(["big brevity", "big brother"]);

    const excluded = suggest("-big b");
    expect(excluded.term.sign).toBe("-");
    expect(tagKeys(excluded).sort()).toEqual(["big books artist", "big brevity", "big brother"]);
  });

  test("marks tags applied elsewhere, matching aliases and key spelling", () => {
    const result = suggest('f:"Big_brevity$" female:big');
    const applied = result.items.find(
      (item) => item.kind === "tag" && item.entry.key === "big brevity",
    );

    expect(applied?.kind).toBe("tag");
    if (applied?.kind === "tag") {
      expect(applied.applied?.raw).toBe('f:"Big_brevity$"');
    }

    // An applied quoted tag must not be pulled into the merged phrase being typed.
    const afterQuote = suggest('female:"big brevity$" big b');
    const later = afterQuote.items.find(
      (item) => item.kind === "tag" && item.entry.key === "big brevity",
    );
    expect(later?.kind === "tag" ? later.applied?.raw : null).toBe('female:"big brevity$"');

    // The term being edited is not itself "already applied".
    const active = suggest("female:big");
    expect(active.items.every((item) => item.kind === "tag" && item.applied === null)).toBe(true);
  });

  test("ranks prefix matches ahead of substrings and reports every match", () => {
    const result = suggest("big");

    expect(tagKeys(result).sort()).toEqual([
      "big books artist",
      "big brevity",
      "big brother",
      "big dick",
    ]);
    expect(result.total).toBe(4);
    expect(result.empty).toBe(false);

    const brevity = suggest("brevity");
    expect(tagKeys(brevity).slice(0, 2)).toEqual(["big brevity", "small brevity"]);
  });

  test("matches word initials as an abbreviation, below contiguous matches", () => {
    const female = suggest("female:bb");
    expect(tagKeys(female).sort()).toEqual(["big brevity", "big brother"]);
    expect(female.total).toBe(2);

    const all = suggest("bb");
    expect(tagKeys(all).sort()).toEqual(["big books artist", "big brevity", "big brother"]);

    // One letter is a prefix query, never an initials guess; an unknown pair matches nothing.
    expect(suggest("female:sb").total).toBe(1);
    expect(tagKeys(suggest("female:sb"))).toEqual(["small brevity"]);
    expect(suggest("female:zz").total).toBe(0);

    // Initials are not one contiguous slice, so the row carries no highlight span.
    const brevity = all.items.find(
      (item) => item.kind === "tag" && item.entry.key === "big brevity",
    );
    expect(brevity?.kind === "tag" ? brevity.match?.start : undefined).toBe(-1);
  });

  test("filters tags by a namespace", () => {
    const result = suggest("female:big");

    expect(tagKeys(result).sort()).toEqual(["big brevity", "big brother"]);
    expect(result.items.every((item) => item.kind === "tag" && item.entry.ns.id === "female")).toBe(
      true,
    );
  });

  test("keeps only the best matches for the display limit without changing rank or total", () => {
    const full = buildSuggestions(INDEX, "b", 1, new Map(), 50);
    const bounded = buildSuggestions(INDEX, "b", 1, new Map(), 2);
    const none = buildSuggestions(INDEX, "b", 1, new Map(), 0);

    expect(full.total).toBeGreaterThan(2);
    expect(bounded.total).toBe(full.total);
    expect(bounded.items).toHaveLength(2);
    expect(tagKeys(bounded)).toEqual(tagKeys(full).slice(0, 2));

    // Even when nothing is displayed the match count stays accurate.
    expect(none.total).toBe(full.total);
    expect(none.items).toHaveLength(0);
  });

  test("resolves empty-query recents from the sorted namespace arrays", () => {
    const base = buildTagIndex(
      {
        data: [
          { namespace: "female", data: { "big brevity": {}, "sole female": {} } },
          { namespace: "male", data: { "sole male": {} } },
        ],
      },
      1,
    );

    const index: TagIndex = {
      entries: base.entries,
      updated: base.updated,
      byNamespace: base.byNamespace,
      maxCount: base.maxCount,
    };

    const usage = usageOf([
      ["female", "sole female", 3],
      ["male", "sole male", 1],
    ]);
    const result = buildSuggestions(index, "", 0, usage, 50);

    expect(tagKeys(result).slice(0, 2)).toEqual(["sole female", "sole male"]);
    expect(result.items[0]?.kind).toBe("tag");
    if (result.items[0]?.kind === "tag") {
      expect(result.items[0].recent).toBe(true);
    }
  });

  test("completes namespaces, keeping any typed value", () => {
    const result = suggest("fem");
    const first = result.items[0];

    expect(first?.kind).toBe("namespace");
    if (first?.kind === "namespace") {
      expect(first.ns.id).toBe("female");
      expect(suggestionInsertion(first, "")).toBe("f:");
    }

    const partial = suggest("fem:big");
    const namespace = partial.items[0];
    expect(namespace?.kind).toBe("namespace");
    if (namespace?.kind === "namespace") {
      expect(namespace.tail).toBe("big");
      expect(suggestionInsertion(namespace, "-")).toBe("-f:big");
    }
  });

  test("quotes multi-word tags without closing an open quote", () => {
    const result = suggest('female:"big b');
    const first = result.items[0];

    expect(first?.kind).toBe("tag");
    if (first?.kind === "tag") {
      expect(first.entry.key).toBe("big brevity");
      expect(suggestionInsertion(first, "")).toBe('f:"big brevity$"');
    }
  });

  test("shows recents and namespaces for an empty query", () => {
    const result = suggest("", usageOf([["female", "sole female", 3]]));
    const first = result.items[0];

    expect(result.empty).toBe(true);
    expect(first?.kind).toBe("tag");
    if (first?.kind === "tag") {
      expect(first.entry.key).toBe("sole female");
      expect(first.recent).toBe(true);
    }
    expect(result.items.some((item) => item.kind === "namespace")).toBe(true);
  });

  test("boosts tags the user picked before", () => {
    const boosted = suggest("big", usageOf([["female", "big brother", 5]]));
    const first = boosted.items[0];

    expect(first?.kind).toBe("tag");
    if (first?.kind === "tag") {
      expect(first.entry.key).toBe("big brother");
    }
  });

  test("ranks a namespace's tags by popularity when only the prefix is typed", () => {
    const result = buildSuggestions(POPULAR, "language:", "language:".length, new Map(), 50);

    expect(tagKeys(result).slice(0, 4)).toEqual(["translated", "english", "chinese", "japanese"]);
    expect(result.empty).toBe(true);
  });

  test("returns nothing for unknown and prototype-named queries", () => {
    const unknown = suggest("zz:foo");
    expect(unknown.items).toHaveLength(0);
    expect(unknown.empty).toBe(false);

    for (const query of ["constructor", "__proto__"]) {
      const result = popularSuggest(query);
      expect(result.items).toEqual([]);
      expect(result.total).toBe(0);
    }
  });

  test("computes the effective sign from the term and the exclusion toggle", () => {
    const excluded = parseSearchTerms("-female:big")[0];
    const included = parseSearchTerms("female:big")[0];
    if (!excluded || !included) {
      throw new Error("expected parsed terms");
    }

    expect(effectiveSign(excluded, false)).toBe("-");
    expect(effectiveSign(included, true)).toBe("-");
    expect(effectiveSign(excluded, true)).toBe("-");
  });

  describe("popularity", () => {
    test("decides between competing prefixes", () => {
      const first = (query: string): string | undefined => tagKeys(popularSuggest(query))[0];

      expect(first("en")).toBe("english");
      expect(first("ja")).toBe("japanese");
      expect(first("ch")).toBe("chinese");
      expect(first("trans")).toBe("translated");
      expect(first("big b")).toBe("big brevity");
    });

    test("does not let a huge substring count dominate a short query", () => {
      const keys = tagKeys(popularSuggest("en"));

      expect(keys.slice(0, 5)).not.toContain("ai generated");
    });

    test("keeps a popular exact short tag first", () => {
      expect(tagKeys(popularSuggest("3d"))[0]).toBe("3d");
    });

    test("does not rank bookkeeping tags by gallery count", () => {
      expect(tagKeys(popularSuggest("re"))[0]).toBe("resident evil");
    });

    test("works from language aliases without popularity data", () => {
      const index = buildTagIndex(
        {
          data: [
            { namespace: "language", data: { english: {} } },
            { namespace: "artist", data: { en: {} } },
            { namespace: "female", data: { entry: {} } },
          ],
        },
        1,
      );
      const result = buildSuggestions(index, "en", 2, new Map(), 50);

      expect(tagKeys(result)[0]).toBe("english");
    });
  });

  test("a remembered pick overrides the popularity prior for its prefix", () => {
    const plain = tagKeys(popularSuggest("en"));
    expect(plain[0]).toBe("english");

    const now = Date.now();
    const matching = popularSuggest("en", new Map([completion("en", "entry", now)]));
    expect(tagKeys(matching)[0]).toBe("entry");

    // The same pick under a different typed prefix changes nothing.
    const unrelated = popularSuggest("en", new Map([completion("ene", "entry", now)]));
    expect(tagKeys(unrelated)[0]).toBe("english");
  });

  test("a remembered pick decays and expires", () => {
    const now = Date.now();
    const scoreAt = (lastUsed: number): number => {
      const result = popularSuggest("en", new Map([completion("en", "entry", lastUsed)]));
      return (
        result.items.find((item) => item.kind === "tag" && item.entry.key === "entry")?.score ?? 0
      );
    };

    expect(scoreAt(now - 30 * 24 * 60 * 60 * 1000)).toBeLessThan(scoreAt(now));

    const expired = popularSuggest(
      "en",
      new Map([completion("en", "entry", now - COMPLETION_TTL_MS - 1)]),
    );
    expect(tagKeys(expired)[0]).toBe("english");
  });

  test("namespace-scoped picks stay in their namespace", () => {
    const completions = new Map([completion("en", "entry", Date.now(), 1, "male", "male")]);
    const enemaScore = (text: string): number => {
      const result = buildSuggestions(POPULAR, text, text.length, new Map(), 50, completions);
      return (
        result.items.find((item) => item.kind === "tag" && item.entry.key === "entry")?.score ?? 0
      );
    };

    expect(enemaScore("male:en")).toBeGreaterThan(enemaScore("en"));
  });
});
