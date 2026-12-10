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
import { createListStore } from "../store";
import { collapseWhitespace } from "../strings";

export interface QuickTag {
  name: string;
  query: string;
  savedAt: number;
}

const VERSION = 1;
export const QUICK_TAG_LIMIT = 32;

/** Records may carry extra fields such as `mode` and `pinned`; they are ignored, not rejected. */
function isQuickTag(value: unknown): value is QuickTag {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.name === "string" &&
    typeof value.query === "string" &&
    isFiniteNumber(value.savedAt)
  );
}

/** The stored list reduced to valid quick tags; anything else is an empty list. */
function decodeQuickTags(raw: unknown): QuickTag[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(isQuickTag);
}

const store = createListStore<QuickTag>(STORAGE_KEYS.quickTags, VERSION, decodeQuickTags);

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
  return cleanTags(store.read())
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

/** One imported quick tag reduced to a clean entry, or null when it is not one. */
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
