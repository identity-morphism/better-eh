/**
 * Turn the upstream EhTagTranslation payload into the namespace → sorted keys map the index and the
 * repository asset both use. Pure: the data workflow imports this without a userscript
 * environment.
 */

import { compareStrings } from "../guards";
import { cleanTagKey, tagNamespace } from "./model";

/**
 * Clean a key list the one way every index source does: clean each key, drop empties and
 * duplicates. Order is preserved; producers that need sorted keys sort afterwards.
 */
export function cleanTagKeys(keys: readonly string[]): string[] {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const key of keys) {
    const value = cleanTagKey(key);
    if (value !== "" && !seen.has(value)) {
      seen.add(value);
      cleaned.push(value);
    }
  }
  return cleaned;
}

/** Reject malformed payloads instead of building a partial index. */
export function vocabularyGroups(raw: unknown): Map<string, readonly string[]> {
  const rawData = typeof raw === "object" && raw !== null && "data" in raw ? raw.data : null;
  if (!Array.isArray(rawData)) {
    throw new Error("Tag database has an unexpected shape");
  }

  const groups = new Map<string, Set<string>>();
  for (const group of rawData as readonly unknown[]) {
    if (typeof group !== "object" || group === null) {
      continue;
    }
    const namespaceName = "namespace" in group ? group.namespace : null;
    const namespace = typeof namespaceName === "string" ? tagNamespace(namespaceName) : null;
    const tagData = "data" in group ? group.data : null;
    if (!namespace || typeof tagData !== "object" || tagData === null || Array.isArray(tagData)) {
      continue;
    }

    let keys = groups.get(namespace.id);
    if (!keys) {
      keys = new Set<string>();
      groups.set(namespace.id, keys);
    }
    for (const cleaned of cleanTagKeys(Object.keys(tagData))) {
      keys.add(cleaned);
    }
  }

  const sorted = new Map<string, readonly string[]>();
  for (const [id, keys] of [...groups.entries()].sort((a, b) => compareStrings(a[0], b[0]))) {
    // A group whose keys all cleaned away carries no vocabulary; drop it rather than encode an
    // empty group the decoder would reject whole.
    if (keys.size > 0) {
      sorted.set(id, [...keys].sort(compareStrings));
    }
  }
  if (sorted.size === 0) {
    throw new Error("Tag database is empty");
  }
  return sorted;
}
