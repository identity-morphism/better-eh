/**
 * Suggestion ranking for the tag search combobox.
 *
 * Matching runs over the compact in-memory index. A tag may contain spaces, while the search
 * grammar splits on whitespace, so the engine also tries the longest run of words that ends at the
 * caret: typing `big b` completes `big breasts` instead of offering every tag that starts with `b`.
 * Results are ranked by match quality (exact, prefix, word start, substring, word initials),
 * gallery popularity, namespace popularity, key length, and the user's own history.
 */

import { compareStrings, DAY_MS } from "../guards";
import type { TagEntry, TagIndex } from "./db";
import {
  caretPhrases,
  fold,
  formatTagToken,
  parseSearchTerms,
  TAG_NAMESPACES,
  tagId,
  tagIdentityFromFolded,
  termAt,
  termTagIdentity,
} from "./model";
import type { NamespaceId, SearchTerm, TagNamespace, TagSign } from "./model";
import type { TagCompletion, TagUsage } from "./usage";
import { COMPLETION_HALF_LIFE_MS, COMPLETION_TTL_MS, completionId } from "./usage";

const RECENT_LIMIT = 8;
const POPULARITY_WEIGHT = 450;
const ALIAS_BOOST = 500;

/**
 * High-confidence abbreviations that should work even before the popularity snapshot is available.
 * Language codes are the common case: typing `en` should complete `language:english`, not a
 * two-letter artist name.
 */
const LANGUAGE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  ar: ["arabic"],
  bg: ["bulgarian"],
  cn: ["chinese"],
  cs: ["czech"],
  da: ["danish"],
  de: ["german"],
  el: ["greek"],
  en: ["english"],
  es: ["spanish"],
  et: ["estonian"],
  fa: ["persian"],
  fi: ["finnish"],
  fr: ["french"],
  he: ["hebrew"],
  hi: ["hindi"],
  hr: ["croatian"],
  hu: ["hungarian"],
  id: ["indonesian"],
  it: ["italian"],
  ja: ["japanese"],
  jp: ["japanese"],
  ko: ["korean"],
  kr: ["korean"],
  lt: ["lithuanian"],
  lv: ["latvian"],
  nl: ["dutch"],
  no: ["norwegian"],
  pl: ["polish"],
  pt: ["portuguese"],
  ro: ["romanian"],
  ru: ["russian"],
  sk: ["slovak"],
  sl: ["slovenian"],
  sr: ["serbian"],
  sv: ["swedish"],
  th: ["thai"],
  tr: ["turkish"],
  uk: ["ukrainian"],
  vi: ["vietnamese"],
  zh: ["chinese"],
};

/**
 * Gallery-common bookkeeping tags that users almost never search for. Their counts are real but
 * would otherwise put them above content tags for short prefixes (`re` -> `replaced`).
 */
const MAINTENANCE_TAGS: Readonly<Record<string, true>> = {
  "already uploaded": true,
  "extraneous ads": true,
  replaced: true,
};

type MatchKind = "exact" | "prefix" | "word" | "substring" | "initials";

interface TagSuggestion {
  readonly kind: "tag";
  readonly entry: TagEntry;
  readonly score: number;
  /** Matched slice inside the folded tag key, or null for unqueried rows (recents). */
  readonly match: { readonly start: number; readonly length: number } | null;
  /** Set when the tag is already present elsewhere in the query. */
  readonly applied: SearchTerm | null;
  readonly recent: boolean;
}

interface NamespaceSuggestion {
  readonly kind: "namespace";
  readonly ns: TagNamespace;
  readonly score: number;
  /** Part of the term after `namespace:`; kept when completing a partially typed namespace. */
  readonly tail: string;
}

export type Suggestion = TagSuggestion | NamespaceSuggestion;

export interface SuggestResult {
  readonly term: SearchTerm;
  readonly items: readonly Suggestion[];
  /** Every matching tag, before the display limit. */
  readonly total: number;
  readonly empty: boolean;
}

function usageBoost(usage: ReadonlyMap<string, TagUsage>, entry: TagEntry, now: number): number {
  const use = usage.get(tagId(entry.ns.id, entry.key));
  if (!use) {
    return 0;
  }
  const age = Math.max(0, now - use.lastUsed) / DAY_MS;
  const recency = age < 1 ? 60 : age < 7 ? 40 : age < 30 ? 20 : 0;
  return Math.min(100, use.count * 10) + recency;
}

/**
 * A prefix-specific pick outweighs the popularity prior (450 at most), so choosing `enema` for `en`
 * sticks. The weight halves monthly and disappears after {@link COMPLETION_TTL_MS}.
 */
function completionBoost(
  completions: ReadonlyMap<string, TagCompletion>,
  entry: TagEntry,
  prefixNs: NamespaceId | "",
  prefix: string,
  now: number,
): number {
  const remembered = completions.get(
    completionId({ prefixNs, prefix, ns: entry.ns.id, key: entry.key }),
  );
  if (!remembered) {
    return 0;
  }
  const age = Math.max(0, now - remembered.lastUsed);
  if (age >= COMPLETION_TTL_MS) {
    return 0;
  }
  const decay = Math.pow(0.5, age / COMPLETION_HALF_LIFE_MS);
  return (800 + Math.min(4, Math.max(0, remembered.count - 1)) * 100) * decay;
}

/**
 * Word-initials score for an abbreviation like `bb` standing for `big breasts`.
 *
 * The compacted query must be a prefix of the key's word initials, which needs at least two letters
 * and at least two words. The cheap first-letter reject runs before any word split, so the full
 * scan stays one `indexOf` plus a char compare for almost every entry. A null return means no
 * initials match; the caller ranks the hit below substring matches.
 */
function initialsScore(key: string, query: string): number | null {
  const compact = query.replace(/ /g, "");
  if (compact.length < 2 || key.charCodeAt(0) !== compact.charCodeAt(0)) {
    return null;
  }
  const words = key.split(" ");
  if (words.length < 2) {
    return null;
  }
  const initials = words.map((word) => word.charAt(0)).join("");
  if (!initials.startsWith(compact)) {
    return null;
  }
  // Shorter keys and closer initial counts win; popularity applies the substring factor below.
  return 240 - Math.min(words.length - compact.length, 10) * 4 - Math.min(key.length, 40) * 0.5;
}

function scoreTag(
  entry: TagEntry,
  query: string,
  maxCount: number,
): { score: number; at: number } | null {
  const key = entry.folded;
  const at = key.indexOf(query);
  if (at < 0) {
    let initials = initialsScore(key, query);
    if (initials === null) {
      return null;
    }
    initials += entry.ns.weight * 2;
    const maintenance = entry.ns.id === "other" && Object.hasOwn(MAINTENANCE_TAGS, entry.folded);
    if (!maintenance && maxCount > 0 && entry.count > 0) {
      initials += POPULARITY_WEIGHT * 0.15 * (Math.log1p(entry.count) / Math.log1p(maxCount));
    }
    return { score: initials, at: -1 };
  }

  let score: number;
  let kind: MatchKind;
  if (key.length === query.length) {
    score = 1000;
    kind = "exact";
  } else if (at === 0) {
    score = 800;
    kind = "prefix";
  } else if (key[at - 1] === " ") {
    score = 500;
    kind = "word";
  } else if (query.length >= 2) {
    score = 260;
    kind = "substring";
  } else {
    return null;
  }

  score -= Math.min(at, 40) * 2;
  score -= Math.min(key.length, 100) * 0.8;
  score += entry.ns.weight * 2;

  const maintenance = entry.ns.id === "other" && Object.hasOwn(MAINTENANCE_TAGS, entry.folded);
  if (!maintenance && maxCount > 0 && entry.count > 0) {
    // Fill in partial matches less aggressively: a huge count must not turn a substring hit
    // (`en` inside `ai generated`) into a top suggestion.
    const factor = kind === "substring" ? 0.15 : kind === "word" ? 0.5 : 1;
    score += POPULARITY_WEIGHT * factor * (Math.log1p(entry.count) / Math.log1p(maxCount));
  }

  // Aliases are the offline fallback: when gallery counts are available they already rank the
  // common language tag, and applying both can over-promote codes that are common prefixes.
  if (maxCount === 0) {
    const aliases = Object.hasOwn(LANGUAGE_ALIASES, query) ? LANGUAGE_ALIASES[query] : undefined;
    if (aliases !== undefined && entry.ns.id === "language" && aliases.includes(entry.folded)) {
      score += ALIAS_BOOST;
    }
  }

  return { score, at };
}

function namespaceSuggestions(query: string, tail: string): NamespaceSuggestion[] {
  const matches =
    query === ""
      ? TAG_NAMESPACES
      : TAG_NAMESPACES.filter((ns) => ns.id.startsWith(query) || ns.alias.startsWith(query));
  return matches.map((ns) => ({
    kind: "namespace",
    ns,
    tail,
    score: 2000 + ns.weight,
  }));
}

function appliedTerms(terms: readonly SearchTerm[], phrase: SearchTerm): Map<string, SearchTerm> {
  const applied = new Map<string, SearchTerm>();
  for (const term of terms) {
    const id = termTagIdentity(term);
    if (id === null) {
      continue;
    }
    if (term.start >= phrase.start && term.end <= phrase.end) {
      continue;
    }
    if (!applied.has(id)) {
      applied.set(id, term);
    }
  }
  return applied;
}

/**
 * Resolve a saved usage id (`namespace\0rawKey`).
 *
 * Namespace arrays are key-sorted by construction (the same `<` ordering the binary search uses),
 * so an exact raw key always resolves here; an id for a deleted or respelled tag simply has no
 * entry. No whole-index map is materialised for the sake of recents.
 */
function usageEntry(index: TagIndex, id: string): TagEntry | null {
  const separator = id.indexOf("\u0000");
  if (separator < 0) {
    return null;
  }
  const entries = index.byNamespace.get(id.slice(0, separator) as NamespaceId);
  if (entries === undefined) {
    return null;
  }
  const key = id.slice(separator + 1);
  let low = 0;
  let high = entries.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const entry = entries[middle];
    if (entry === undefined) {
      break;
    }
    if (entry.key === key) {
      return entry;
    }
    if (entry.key < key) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return null;
}

function recentEntries(
  index: TagIndex,
  usage: ReadonlyMap<string, TagUsage>,
  limit: number,
  now: number,
): TagEntry[] {
  return [...usage.entries()]
    .map(([id]) => {
      const entry = usageEntry(index, id);
      if (!entry) {
        return null;
      }
      return { entry, score: usageBoost(usage, entry, now) };
    })
    .filter((item): item is { entry: TagEntry; score: number } => item !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.entry);
}

/** The ranking order shared by the full sort and the bounded shortlist. */
function compareRank(score: number, entry: TagEntry, otherScore: number, other: TagEntry): number {
  return (
    otherScore - score ||
    entry.key.length - other.key.length ||
    (entry.key < other.key ? -1 : entry.key > other.key ? 1 : 0) ||
    (entry.ns.id < other.ns.id ? -1 : 1)
  );
}

/** Insert into the score-ordered shortlist, dropping the worst entry past `limit`. */
function keepBestTag(items: TagSuggestion[], candidate: TagSuggestion, limit: number): void {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const current = items[middle];
    if (
      current !== undefined &&
      compareRank(candidate.score, candidate.entry, current.score, current.entry) < 0
    ) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  items.splice(low, 0, candidate);
  if (items.length > limit) {
    items.pop();
  }
}

function tagSuggestions(
  entries: readonly TagEntry[],
  query: string,
  applied: ReadonlyMap<string, SearchTerm>,
  usage: ReadonlyMap<string, TagUsage>,
  now: number,
  maxCount: number,
  prefixNs: NamespaceId | "",
  completions: ReadonlyMap<string, TagCompletion>,
  limit: number,
): { items: TagSuggestion[]; total: number } {
  const items: TagSuggestion[] = [];
  let total = 0;
  // Empty maps are the common case (no picks yet); skip two id constructions per match then.
  const hasUsage = usage.size > 0;
  const hasCompletions = completions.size > 0;
  const hasApplied = applied.size > 0;

  for (const entry of entries) {
    const match = scoreTag(entry, query, maxCount);
    if (!match) {
      continue;
    }
    total++;
    if (limit <= 0) {
      continue;
    }
    const score =
      match.score +
      (hasUsage ? usageBoost(usage, entry, now) : 0) +
      (hasCompletions ? completionBoost(completions, entry, prefixNs, query, now) : 0);
    // Reject before building the suggestion: a match that cannot enter the shortlist must not
    // allocate its identity string or result object. Only the best `limit` can ever be displayed.
    const worst = items.length >= limit ? items[items.length - 1] : undefined;
    if (worst !== undefined && compareRank(score, entry, worst.score, worst.entry) >= 0) {
      continue;
    }
    keepBestTag(
      items,
      {
        kind: "tag",
        entry,
        score,
        match: { start: match.at, length: query.length },
        applied: hasApplied
          ? (applied.get(tagIdentityFromFolded(entry.ns, entry.folded)) ?? null)
          : null,
        recent: hasUsage && usage.has(tagId(entry.ns.id, entry.key)),
      },
      limit,
    );
  }

  return { items, total };
}

function tagItems(
  entries: readonly TagEntry[],
  applied: ReadonlyMap<string, SearchTerm>,
  usage: ReadonlyMap<string, TagUsage>,
): TagSuggestion[] {
  return entries.map((entry) => ({
    kind: "tag",
    entry,
    score: 0,
    match: null,
    applied: applied.get(tagIdentityFromFolded(entry.ns, entry.folded)) ?? null,
    recent: usage.has(tagId(entry.ns.id, entry.key)),
  }));
}

function searchPhrase(
  index: TagIndex,
  phrase: SearchTerm,
  terms: readonly SearchTerm[],
  usage: ReadonlyMap<string, TagUsage>,
  limit: number,
  now: number,
  completions: ReadonlyMap<string, TagCompletion>,
): SuggestResult {
  const applied = appliedTerms(terms, phrase);

  if (phrase.nsRaw !== null && phrase.ns === null) {
    const items = namespaceSuggestions(fold(phrase.nsRaw), phrase.value).slice(0, limit);
    return { term: phrase, items, total: items.length, empty: false };
  }

  if (phrase.ns !== null) {
    const namespace = phrase.ns;
    const entries = index.byNamespace.get(namespace.id) ?? [];
    const query = fold(phrase.value);

    if (query === "") {
      const recent = recentEntries(index, usage, RECENT_LIMIT, now).filter(
        (entry) => entry.ns.id === namespace.id,
      );
      const seen = new Set(recent.map((entry) => entry.key));
      const rest = entries
        .filter((entry) => !seen.has(entry.key))
        .sort((a, b) => b.count - a.count || compareStrings(a.key, b.key))
        .slice(0, Math.max(0, limit - recent.length));
      const items = tagItems([...recent, ...rest].slice(0, limit), applied, usage).map(
        (item, position) => ({
          ...item,
          recent: position < recent.length,
        }),
      );
      return { term: phrase, items, total: entries.length, empty: true };
    }

    const { items, total } = tagSuggestions(
      entries,
      query,
      applied,
      usage,
      now,
      index.maxCount,
      namespace.id,
      completions,
      limit,
    );
    return { term: phrase, items, total, empty: false };
  }

  const query = fold(phrase.value);
  if (query === "") {
    const recent = recentEntries(index, usage, RECENT_LIMIT, now);
    const tagItemsResult = tagItems(recent, applied, usage);
    const namespaces = namespaceSuggestions("", "");
    return {
      term: phrase,
      items: [...tagItemsResult, ...namespaces].slice(0, limit),
      total: tagItemsResult.length + namespaces.length,
      empty: true,
    };
  }

  const namespaces = namespaceSuggestions(query, "");
  const { items, total } = tagSuggestions(
    index.entries,
    query,
    applied,
    usage,
    now,
    index.maxCount,
    "",
    completions,
    limit,
  );
  return {
    term: phrase,
    items: [...namespaces, ...items].slice(0, limit),
    total: total + namespaces.length,
    empty: false,
  };
}

/** Build the suggestion list for the phrase ending at the caret. */
export function buildSuggestions(
  index: TagIndex,
  text: string,
  caret: number,
  usage: ReadonlyMap<string, TagUsage> = new Map(),
  limit = 50,
  completions: ReadonlyMap<string, TagCompletion> = new Map(),
): SuggestResult {
  const now = Date.now();
  const terms = parseSearchTerms(text);
  const active = termAt(text, caret);
  let empty: SuggestResult | null = null;

  for (const phrase of caretPhrases(text, terms, active)) {
    const result = searchPhrase(index, phrase, terms, usage, limit, now, completions);
    if (result.items.length > 0) {
      return result;
    }
    empty = result;
  }

  return empty ?? { term: active, items: [], total: 0, empty: active.value === "" };
}

/** The token a suggestion applies to the query. */
export function suggestionInsertion(suggestion: Suggestion, sign: TagSign): string {
  if (suggestion.kind === "namespace") {
    return `${sign}${suggestion.ns.alias}:${suggestion.tail}`;
  }
  return formatTagToken(suggestion.entry.ns.id, suggestion.entry.key, sign);
}

/** Resolve the effective sign for an insertion. */
export function effectiveSign(term: SearchTerm, exclude: boolean): TagSign {
  return exclude ? "-" : term.sign;
}
