/**
 * Picked-tag memory: usage counts and confirmed completions, pruned and persisted.
 *
 * The index build and the user's own history have separate owners: this module owns the history,
 * its picked-tag types and their persistence.
 */

import { DAY_MS, isRecord } from "../guards";
import { STORAGE_KEYS } from "../storage-keys";
import { createStore } from "../store";
import type { NamespaceId } from "./model";
import { canonicalNamespaceId, cleanTagKey, fold, tagId } from "./model";

/** How often a tag or prefix was picked, and when it was last picked. */
export interface TimedCount {
  readonly count: number;
  readonly lastUsed: number;
}

export type TagUsage = TimedCount;
export type TagCompletion = TimedCount;

/** The (typed prefix, picked tag) pair the user confirmed from the combobox. */
export interface TagCompletionInput {
  /** Namespace of the typed phrase: `""` for an unqualified search. */
  readonly prefixNs: NamespaceId | "";
  /** The folded phrase value the user typed, without namespace or sign. */
  readonly prefix: string;
  readonly ns: NamespaceId | "";
  readonly key: string;
}

export const TAG_COMPLETIONS_KEY = STORAGE_KEYS.tagCompletions;
const USAGE_LIMIT = 256;
const COMPLETION_LIMIT = 256;
/** Picks older than this stop affecting ranking and are dropped from storage. */
export const COMPLETION_TTL_MS = 90 * DAY_MS;
/** A pick's weight halves every 30 days, so a one-off choice fades. */
export const COMPLETION_HALF_LIFE_MS = 30 * DAY_MS;

/** Store payload: only well-formed timed counts survive a read. */
function decodeTimedCounts(raw: unknown): Record<string, TimedCount> {
  if (!isRecord(raw)) {
    return {};
  }
  const counts: Record<string, TimedCount> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!isRecord(value)) {
      continue;
    }
    const { count, lastUsed } = value;
    if (typeof count !== "number" || typeof lastUsed !== "number") {
      continue;
    }
    if (!Number.isFinite(count) || count < 1 || !Number.isFinite(lastUsed)) {
      continue;
    }
    counts[id] = { count, lastUsed };
  }
  return counts;
}

const usageStore = createStore<Record<string, TimedCount>>({
  key: STORAGE_KEYS.tagUsage,
  version: 1,
  empty: () => ({}),
  decode: decodeTimedCounts,
});

const completionStore = createStore<Record<string, TimedCount>>({
  key: STORAGE_KEYS.tagCompletions,
  version: 1,
  empty: () => ({}),
  decode: decodeTimedCounts,
});

/**
 * The timed-count records in `stored`, dropping picks older than `ttl` when one is given. Expired
 * picks stay on disk until the store is next written.
 */
function readTimedCounts(
  stored: Record<string, TimedCount>,
  ttl?: number,
  now = Date.now(),
): Map<string, TimedCount> {
  const counts = new Map<string, TimedCount>();
  for (const [id, value] of Object.entries(stored)) {
    if (ttl !== undefined && now - value.lastUsed >= ttl) {
      continue;
    }
    counts.set(id, value);
  }
  return counts;
}

/** Drop the oldest entries past `limit`, then persist the survivors. */
function writePruned(
  counts: Map<string, TimedCount>,
  limit: number,
  write: (value: Record<string, TimedCount>) => void,
): void {
  if (counts.size > limit) {
    const oldest = [...counts.entries()]
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed)
      .slice(0, counts.size - limit);
    for (const [idToDrop] of oldest) {
      counts.delete(idToDrop);
    }
  }
  write(Object.fromEntries(counts));
}

let usage: Map<string, TagUsage> | null = null;

function readUsage(): Map<string, TagUsage> {
  if (usage) {
    return usage;
  }
  usage = readTimedCounts(usageStore.read());
  return usage;
}

// Another tab's picks replace the cached map.
usageStore.subscribeExternal((stored) => {
  usage = readTimedCounts(stored);
});

/** Tags the user picked before, for recency ranking and the empty-query state. */
export function tagUsage(): ReadonlyMap<string, TagUsage> {
  return new Map(readUsage());
}

/** Remember a picked tag so it ranks higher next time. */
export function recordTagUse(ns: string, key: string): void {
  const current = readUsage();
  const id = tagId(ns, key);
  const previous = current.get(id);
  current.set(id, {
    count: (previous?.count ?? 0) + 1,
    lastUsed: Date.now(),
  });
  writePruned(current, USAGE_LIMIT, (value) => usageStore.write(value));
}

/**
 * Identity of a remembered completion: the same tag can be preferred for different prefixes and
 * namespace-scoped searches without leaking between them.
 */
function normalizePrefix(prefix: string): string {
  return fold(prefix).trim();
}

export function completionId(input: TagCompletionInput): string {
  // Namespace and key are canonicalised like every other identity, so a caller spelling
  // `f:` or a raw key still records against the same completion. Keys stay raw-cleaned
  // (not folded), matching the storage key `tagId` uses. An empty `prefixNs` stays empty:
  // `canonicalNamespaceId("")` is `""`, so the unqualified scope keeps its own key.
  const ns = canonicalNamespaceId(input.ns);
  const prefixNs = input.prefixNs === "" ? "" : canonicalNamespaceId(input.prefixNs);
  return [prefixNs, normalizePrefix(input.prefix), ns, cleanTagKey(input.key)].join("\u0000");
}

let completions: Map<string, TagCompletion> | null = null;

function readCompletions(): Map<string, TagCompletion> {
  if (completions) {
    return completions;
  }
  completions = readTimedCounts(completionStore.read());
  return completions;
}

// Another tab's completions replace the cached map, like usage picks.
completionStore.subscribeExternal((stored) => {
  completions = readTimedCounts(stored);
});

/** Forget the cached completions; the next read consults storage again. */
export function resetCompletionsCache(): void {
  completions = null;
}

/** Live completions at `now`: the cached records whose last use is inside the TTL. */
function liveCompletions(now: number): Map<string, TagCompletion> {
  const live = new Map<string, TagCompletion>();
  for (const [id, value] of readCompletions()) {
    if (now - value.lastUsed < COMPLETION_TTL_MS) {
      live.set(id, value);
    }
  }
  return live;
}

/** Prefix completions the user confirmed, keyed by {@link completionId}. */
export function tagCompletions(now = Date.now()): ReadonlyMap<string, TagCompletion> {
  return liveCompletions(now);
}

/** Remember that the user picked `key` for this prefix. */
export function recordTagCompletion(input: TagCompletionInput, now = Date.now()): void {
  if (normalizePrefix(input.prefix) === "") {
    return;
  }
  const live = liveCompletions(now);
  const id = completionId(input);
  const previous = live.get(id);
  live.set(id, { count: (previous?.count ?? 0) + 1, lastUsed: now });
  completions = live;
  writePruned(live, COMPLETION_LIMIT, (value) => completionStore.write(value));
}

/** The raw learning records a backup carries: picked tags and confirmed completions. */
export interface TagLearning {
  readonly usage: Record<string, TimedCount>;
  readonly completions: Record<string, TimedCount>;
}

/** Every stored learning record, exactly as persisted (no expiry filtering). */
export function exportTagLearning(): TagLearning {
  return { usage: usageStore.read(), completions: completionStore.read() };
}

function mergeCounts(
  target: Map<string, TimedCount>,
  incoming: ReadonlyMap<string, TimedCount>,
): number {
  let merged = 0;
  for (const [id, value] of incoming) {
    const previous = target.get(id);
    target.set(id, {
      count: (previous?.count ?? 0) + value.count,
      lastUsed: Math.max(previous?.lastUsed ?? 0, value.lastUsed),
    });
    merged += 1;
  }
  return merged;
}

/**
 * Merge learning exported by another browser into this one's stores: counts add, the newest use
 * wins the timestamp, and each store prunes to its bound. Junk records never survive decoding.
 * Returns how many incoming records each store took.
 */
export function mergeTagLearning(imported: { usage?: unknown; completions?: unknown }): {
  usage: number;
  completions: number;
} {
  const now = Date.now();
  const usageIn = new Map(Object.entries(decodeTimedCounts(imported.usage)));
  // Expired imported completions drop here, exactly as expired local ones drop on read.
  const completionsIn = readTimedCounts(
    decodeTimedCounts(imported.completions),
    COMPLETION_TTL_MS,
    now,
  );
  const usageMap = readUsage();
  const usageMerged = mergeCounts(usageMap, usageIn);
  if (usageMerged > 0) {
    writePruned(usageMap, USAGE_LIMIT, (value) => usageStore.write(value));
  }
  const live = liveCompletions(now);
  const completionsMerged = mergeCounts(live, completionsIn);
  if (completionsMerged > 0) {
    completions = live;
    writePruned(live, COMPLETION_LIMIT, (value) => completionStore.write(value));
  }
  return { usage: usageMerged, completions: completionsMerged };
}
