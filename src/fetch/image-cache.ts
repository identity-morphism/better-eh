/**
 * A bounded image cache ordered by page distance rather than insertion time.
 *
 * The reader's reuse is not LRU-shaped: the pages near the current one are what matter, and a page
 * that was just warmed five pages ahead is less valuable than a page two steps behind. Entries
 * carry their page number, and eviction takes the entry farthest from the current page; recency
 * only breaks distance ties.
 */
import { normalizeLimit } from "../guards";

export interface ImageCache<V> {
  /** Read a value; a hit also makes the entry the newest distance tie. */
  get(src: string): V | undefined;
  /** Read a value without touching recency; for pure presence checks. */
  peek(src: string): V | undefined;
  /** Page number stored for an entry, without touching recency. */
  pageOf(src: string): number | null | undefined;
  /** Store a value for a page; `null` page number sorts farthest and evicts first. */
  set(src: string, value: V, pageNum?: number | null): void;
  /** Forget an entry without reporting it as an eviction. */
  delete(src: string): boolean;
  /** Report and drop every entry. */
  clear(): void;
  /** Change capacity, evicting the farthest entries first. */
  setLimit(limit: number): void;
  /** Re-centre the distance ordering on the page the reader now shows. */
  setCurrentPage(pageNum: number): void;
}

interface Entry<V> {
  value: V;
  pageNum: number | null;
  seq: number;
}

export interface ImageCacheOptions<V> {
  limit: number;
  /** Called for every entry the cache drops itself, never for `delete`. */
  onEvict?: (value: V, src: string) => void;
}

export function createImageCache<V>({ limit, onEvict }: ImageCacheOptions<V>): ImageCache<V> {
  const entries = new Map<string, Entry<V>>();
  let capacity = normalizeLimit(limit);
  let currentPage: number | null = null;
  let seq = 0;

  const distance = (entry: Entry<V>): number => {
    if (currentPage === null) {
      return 0;
    }
    // With no page number, recency is the only signal; otherwise an unknown page is the first
    // thing the reader can afford to lose.
    return entry.pageNum === null
      ? Number.POSITIVE_INFINITY
      : Math.abs(entry.pageNum - currentPage);
  };

  const evictOne = (): void => {
    let victim: { src: string; distance: number; seq: number } | null = null;
    for (const [src, entry] of entries) {
      const distanceOf = distance(entry);
      if (
        victim === null ||
        distanceOf > victim.distance ||
        (distanceOf === victim.distance && entry.seq < victim.seq)
      ) {
        victim = { src, distance: distanceOf, seq: entry.seq };
      }
    }
    if (victim === null) {
      return;
    }
    const entry = entries.get(victim.src);
    entries.delete(victim.src);
    if (entry !== undefined) {
      onEvict?.(entry.value, victim.src);
    }
  };

  const trim = (): void => {
    while (entries.size > capacity) {
      evictOne();
    }
  };

  return {
    get(src) {
      const entry = entries.get(src);
      if (entry === undefined) {
        return undefined;
      }
      entry.seq = ++seq;
      return entry.value;
    },
    peek(src) {
      return entries.get(src)?.value;
    },
    pageOf(src) {
      return entries.get(src)?.pageNum;
    },
    set(src, value, pageNum = null) {
      const existing = entries.get(src);
      if (existing === undefined) {
        entries.set(src, { value, pageNum: pageNum ?? null, seq: ++seq });
      } else {
        existing.value = value;
        existing.pageNum = pageNum ?? null;
        existing.seq = ++seq;
      }
      trim();
    },
    delete(src) {
      return entries.delete(src);
    },
    clear() {
      for (const [src, entry] of entries) {
        onEvict?.(entry.value, src);
      }
      entries.clear();
    },
    setLimit(next) {
      capacity = normalizeLimit(next);
      trim();
    },
    setCurrentPage(pageNum) {
      currentPage = Number.isFinite(pageNum) ? pageNum : null;
    },
  };
}
