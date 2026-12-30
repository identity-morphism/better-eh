import { normalizeLimit } from "../guards";

/** A bounded map that drops the least recently used entry once it is full. */
export interface Lru<K, V> {
  /** Read a value and mark it as the most recently used. */
  get(key: K): V | undefined;
  /** Store a value as the most recently used, evicting the oldest entry when full. */
  set(key: K, value: V): void;
  /** Forget an entry; returns whether it was present. */
  delete(key: K): boolean;
  /** Forget every entry. */
  clear(): void;
}

/**
 * Build a least-recently-used cache on a plain Map: insertion order is recency, a hit or a rewrite
 * re-inserts at the newest end, and overflow drops from the oldest end. Callers that need two keys
 * for one value (a requested URL and its final URL) store it under both keys.
 */
export function createLru<K, V>(limit: number): Lru<K, V> {
  const map = new Map<K, V>();
  const capacity = normalizeLimit(limit);

  return {
    get(key) {
      const value = map.get(key);
      if (value === undefined) {
        return undefined;
      }
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      while (map.size > capacity) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        map.delete(oldest);
      }
    },
    delete(key) {
      return map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}
