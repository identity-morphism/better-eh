/**
 * Embedded core tag vocabulary and its popularity.
 *
 * A small, generated slice of the full index so tag suggestions work on the first visit without
 * waiting for the repository asset. The counts are the ones the slice was selected by, so first-run
 * ranking matches the full index's scale. Both payloads are decoded on first use and kept in
 * memory; the full index replaces them once downloaded.
 */

import { CORE_COUNTS_TEXT, CORE_VOCABULARY_TEXT } from "./core-vocabulary";
import type { TagCounts } from "./text-codec";
import { decodeTagCountsText, decodeTagVocabularyText } from "./text-codec";

export interface CoreTagData {
  readonly groups: ReadonlyMap<string, readonly string[]>;
  /** The counts for the selected tags, or null when the generated payload is empty. */
  readonly counts: TagCounts | null;
}

let data: CoreTagData | null | undefined;

/** The embedded namespaces, keys and popularity, or null when a payload is corrupt. */
export function coreTagData(): CoreTagData | null {
  if (data !== undefined) {
    return data;
  }
  let groups: ReadonlyMap<string, readonly string[]>;
  try {
    groups = decodeTagVocabularyText(CORE_VOCABULARY_TEXT).groups;
  } catch {
    data = null;
    return null;
  }
  let counts: TagCounts | null = null;
  if (CORE_COUNTS_TEXT !== "") {
    try {
      counts = decodeTagCountsText(CORE_COUNTS_TEXT).snapshot;
    } catch {
      counts = null;
    }
  }
  data = { groups, counts };
  return data;
}

/** Forget the decoded core; the next read decodes the embedded payloads again. */
export function resetCoreTagData(): void {
  data = undefined;
}
