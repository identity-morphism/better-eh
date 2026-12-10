/**
 * Recent queries.
 *
 * Deduplicated by their normalized text (case and whitespace ignored, so the same search is not
 * stored twice), capped, and expiring. Named quick tags live in `quick-tags`.
 */

import { DAY_MS } from "../guards";
import { STORAGE_KEYS } from "../storage-keys";
import { createListStore } from "../store";
import { collapseWhitespace } from "../strings";

const VERSION = 1;

export const RECENT_LIMIT = 32;
export const RECENT_TTL_MS = 90 * DAY_MS;

interface RecentQuery {
  text: string;
  usedAt: number;
}

function isRecent(value: unknown): value is RecentQuery {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record.text === "string" && typeof record.usedAt === "number";
}

/** The stored list reduced to valid recent queries; anything else is an empty list. */
function decodeRecentQueries(raw: unknown): RecentQuery[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(isRecent);
}

const historyStore = createListStore<RecentQuery>(
  STORAGE_KEYS.searchHistory,
  VERSION,
  decodeRecentQueries,
);

/** Recent queries, newest first, without duplicates or expired entries. */
export function recentQueries(now = Date.now()): RecentQuery[] {
  const seen = new Set<string>();
  const recent: RecentQuery[] = [];
  for (const value of historyStore.read()) {
    if (now - value.usedAt >= RECENT_TTL_MS) {
      continue;
    }
    const text = collapseWhitespace(value.text);
    const key = text.toLowerCase();
    if (text === "" || seen.has(key)) {
      continue;
    }
    seen.add(key);
    recent.push({ text, usedAt: value.usedAt });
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
