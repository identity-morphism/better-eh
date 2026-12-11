/**
 * Named quick tags.
 *
 * A quick tag is a name plus a search expression. Clicking one adds the expression's terms to the
 * current search, or removes them when every term is already present. The storage key is
 * `eh:saved-expressions:v1` (`STORAGE_KEYS.quickTags`).
 */

import type { Unsubscribe } from "../emitter";
import { createEmitter } from "../emitter";
import { isFiniteNumber, isRecord } from "../guards";
import { STORAGE_KEYS } from "../storage-keys";
import { createStore } from "../store";
import { collapseWhitespace } from "../strings";

export interface QuickTag {
  name: string;
  query: string;
  savedAt: number;
}

const VERSION = 1;
export const QUICK_TAG_LIMIT = 32;

/**
 * One unknown record reduced to a clean entry, or null when it is not one. Records may carry extra
 * fields such as `mode` and `pinned`; they are ignored, not rejected. A missing or junk `savedAt`
 * counts as epoch 0 (oldest), for stored records and imports alike.
 */
function salvagedQuickTag(value: unknown): QuickTag | null {
  if (!isRecord(value) || typeof value.name !== "string" || typeof value.query !== "string") {
    return null;
  }
  const name = collapseWhitespace(value.name);
  const query = collapseWhitespace(value.query);
  if (name === "" || query === "") {
    return null;
  }
  const savedAt = isFiniteNumber(value.savedAt) ? value.savedAt : 0;
  return { name, query, savedAt };
}

/** The stored list reduced to clean quick tags; anything else is an empty list. */
function decodeQuickTags(raw: unknown): QuickTag[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const tags: QuickTag[] = [];
  for (const value of raw) {
    const tag = salvagedQuickTag(value);
    if (tag !== null) {
      tags.push(tag);
    }
  }
  return tags;
}

const store = createStore<QuickTag[]>({
  key: STORAGE_KEYS.quickTags,
  version: VERSION,
  empty: () => [],
  decode: decodeQuickTags,
});

const quickTagsChanged = createEmitter<void>();

/** Notify every quick-tag surface after a write so the chip row and history panel agree. */
export function subscribeQuickTags(listener: () => void): Unsubscribe {
  return quickTagsChanged.subscribe(listener);
}

function notify(): void {
  quickTagsChanged.emit();
}

/** Stored entries reduced to the shape the app shows: trimmed, and never blank. */
function cleanTags(values: readonly QuickTag[]): QuickTag[] {
  return values
    .map((entry) => ({
      name: collapseWhitespace(entry.name),
      query: collapseWhitespace(entry.query),
      savedAt: entry.savedAt,
    }))
    .filter((entry) => entry.name !== "" && entry.query !== "");
}

/** Every quick tag, newest first. */
export function quickTags(): QuickTag[] {
  return store
    .read()
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, QUICK_TAG_LIMIT);
}

/** Remove one quick tag by name. */
export function removeQuickTag(name: string): void {
  const key = collapseWhitespace(name).toLowerCase();
  store.write(quickTags().filter((entry) => entry.name.toLowerCase() !== key));
  notify();
}

/** Replace the whole list, as the editor does after adding, renaming and removing rows. */
export function replaceQuickTags(tags: readonly QuickTag[]): void {
  store.write(cleanTags(tags).slice(0, QUICK_TAG_LIMIT));
  notify();
}

/**
 * Merge quick tags exported by another browser into the store: the newest save wins each name
 * (case-insensitive), junk never survives, and the store keeps its cap. Returns how many imported
 * names were new here.
 */
export function mergeQuickTags(importedRaw: readonly unknown[]): number {
  const byName = new Map<string, QuickTag>();
  for (const tag of quickTags()) {
    byName.set(tag.name.toLowerCase(), tag);
  }
  let added = 0;
  for (const raw of importedRaw) {
    const tag = salvagedQuickTag(raw);
    if (tag === null) {
      continue;
    }
    const key = tag.name.toLowerCase();
    const current = byName.get(key);
    if (current === undefined) {
      byName.set(key, tag);
      added += 1;
    } else if (tag.savedAt > current.savedAt) {
      byName.set(key, tag);
    }
  }
  replaceQuickTags([...byName.values()]);
  return added;
}
