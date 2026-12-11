/**
 * Recent queries.
 *
 * Deduplicated by their normalized text (case and whitespace ignored, so the same search is not
 * stored twice), capped, and expiring. Named quick tags live in `quick-tags`.
 */

import { DAY_MS, isFiniteNumber, isRecord } from "../guards";
import { STORAGE_KEYS } from "../storage-keys";
import { createStore } from "../store";
import { collapseWhitespace } from "../strings";

const VERSION = 1;

export const RECENT_LIMIT = 32;
export const RECENT_TTL_MS = 90 * DAY_MS;

export interface RecentQuery {
  text: string;
  usedAt: number;
}

/**
 * The stored list reduced to valid recent queries: collapsed text, blanks dropped; anything else is
 * an empty list. Expiry, dedupe and the cap stay read policy in {@link recentQueries}, where they
 * depend on `now`.
 */
function decodeRecentQueries(raw: unknown): RecentQuery[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const queries: RecentQuery[] = [];
  for (const value of raw) {
    if (!isRecord(value) || typeof value.text !== "string" || !isFiniteNumber(value.usedAt)) {
      continue;
    }
    const text = collapseWhitespace(value.text);
    if (text !== "") {
      queries.push({ text, usedAt: value.usedAt });
    }
  }
  return queries;
}

const historyStore = createStore<RecentQuery[]>({
  key: STORAGE_KEYS.searchHistory,
  version: VERSION,
  empty: () => [],
  decode: decodeRecentQueries,
});

/** Recent queries, newest first, without duplicates or expired entries. */
export function recentQueries(now = Date.now()): RecentQuery[] {
  const seen = new Set<string>();
  const recent: RecentQuery[] = [];
  for (const value of historyStore.read()) {
    if (now - value.usedAt >= RECENT_TTL_MS) {
      continue;
    }
    const key = value.text.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    recent.push(value);
  }
  return recent.slice(0, RECENT_LIMIT);
}

/** Remember a submitted query, moving a repeat to the front. */
export function rememberQuery(text: string, now = Date.now()): void {
  const normalized = collapseWhitespace(text);
  if (normalized === "") {
    return;
  }
  const key = normalized.toLowerCase();
  const next = recentQueries(now).filter((entry) => entry.text.toLowerCase() !== key);
  next.unshift({ text: normalized, usedAt: now });
  historyStore.write(next.slice(0, RECENT_LIMIT));
}

/** Forget every recent query; saved expressions are untouched. */
export function clearRecentQueries(): void {
  historyStore.write([]);
}

/**
 * Merge queries exported by another browser: newest use wins per normalized text, expired entries
 * drop, and the store keeps its cap. Returns how many imported queries were new here.
 */
export function mergeRecentQueries(raw: readonly unknown[], now = Date.now()): number {
  const incoming = decodeRecentQueries(raw);
  const byKey = new Map<string, RecentQuery>();
  for (const entry of recentQueries(now)) {
    byKey.set(entry.text.toLowerCase(), entry);
  }
  let added = 0;
  let changed = false;
  for (const entry of incoming) {
    if (now - entry.usedAt >= RECENT_TTL_MS) {
      continue;
    }
    const key = entry.text.toLowerCase();
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, entry);
      added += 1;
      changed = true;
    } else if (entry.usedAt > existing.usedAt) {
      byKey.set(key, entry);
      changed = true;
    }
  }
  if (changed) {
    historyStore.write(
      [...byKey.values()].sort((a, b) => b.usedAt - a.usedAt).slice(0, RECENT_LIMIT),
    );
  }
  return added;
}
