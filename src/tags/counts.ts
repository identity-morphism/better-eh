/**
 * Tag popularity: cached remote asset.
 *
 * The runtime loads `assets/tag-counts.txt.gz` from this repository over plain `fetch` (raw GitHub
 * and jsDelivr both send CORS headers), so weekly data refreshes do not need a userscript release.
 * Until the first successful download there is no snapshot, so ranking falls back to match quality
 * alone.
 */

import { isRecord } from "../guards";
import { log } from "../log";
import { STORAGE_KEYS } from "../storage-keys";
import { createStore, gmStorage } from "../store";
import { ASSET_RETRY_MS, ASSET_TTL_MS, assetUrls, fetchAsset } from "./mirror";
import type { CachedSnapshot } from "./snapshot";
import { createAssetSnapshot } from "./snapshot";
import type { TagCounts } from "./text-codec";
import { decodeTagCountsText } from "./text-codec";

const REMOTE_URLS = assetUrls("tag-counts.txt.gz");

interface StoredCounts {
  readonly updated: number;
  /** Tag identity to gallery count, as plain JSON. */
  readonly payload: Record<string, number>;
}

/** A decoded snapshot plus its stored form and build stamp. */
interface CachedCounts {
  readonly counts: TagCounts;
  readonly payload: Record<string, number>;
  readonly updated: number;
}

function decodeStoredCounts(raw: unknown): StoredCounts {
  if (!isRecord(raw) || typeof raw.updated !== "number" || !isRecord(raw.payload)) {
    return { updated: 0, payload: {} };
  }
  const payload: Record<string, number> = {};
  for (const [identity, count] of Object.entries(raw.payload)) {
    if (typeof count === "number" && Number.isFinite(count) && count >= 0) {
      payload[identity] = count;
    }
  }
  return { updated: raw.updated, payload };
}

const countsStore = createStore<StoredCounts>(
  {
    key: STORAGE_KEYS.tagCounts,
    version: 4,
    empty: () => ({ updated: 0, payload: {} }),
    decode: decodeStoredCounts,
  },
  gmStorage(),
);

function decodeCountsCache(stored: StoredCounts): CachedSnapshot<CachedCounts> | null {
  if (Object.keys(stored.payload).length === 0) {
    return null;
  }
  const counts = new Map(Object.entries(stored.payload));
  const max = Math.max(0, ...counts.values());
  return {
    value: { counts: { counts, max }, payload: stored.payload, updated: stored.updated },
    updated: stored.updated,
  };
}

async function fetchCounts(): Promise<CachedCounts> {
  const { value } = await fetchAsset(REMOTE_URLS, decodeTagCountsText, {
    label: "Tag count mirror",
    timeoutMs: 12_000,
  });
  log(`Tag counts refreshed: ${value.snapshot.counts.size} tags`);
  return {
    counts: value.snapshot,
    payload: Object.fromEntries(value.snapshot.counts),
    updated: value.header.builtMs,
  };
}

const countsAsset = createAssetSnapshot<StoredCounts, CachedCounts>({
  label: "tag counts",
  ttlMs: ASSET_TTL_MS,
  retryMs: ASSET_RETRY_MS,
  store: countsStore,
  decodeStored: decodeCountsCache,
  encodeStored: (cached, updated) => ({ updated, payload: cached.payload }),
  download: fetchCounts,
  updatedOf: (cached) => cached.updated,
  onError: "cached",
});
const countsSnapshot = countsAsset.snapshot;

/** The best synchronous snapshot: only data downloaded and cached earlier. */
export function getTagCounts(): TagCounts | null {
  return countsSnapshot.get()?.counts ?? null;
}

/** Forget the in-memory counts; the next read consults storage again. */
export function resetTagCounts(): void {
  countsSnapshot.reset();
}

/** Drop the downloaded popularity snapshot from memory and userscript storage. */
export function clearTagCountsCache(): void {
  countsAsset.clearCache();
}

/** Subscribe to a refreshed snapshot. Returns an unsubscribe function. */
export function onTagCountsChange(listener: (value: TagCounts) => void): () => void {
  return countsSnapshot.onChange((cached) => {
    listener(cached.counts);
  });
}

/**
 * Return the cached snapshot, fetching the remote asset when the local copy is stale or absent.
 * Callers generally invoke this in the background while suggestions use {@link getTagCounts}.
 */
export function loadTagCounts(force = false): Promise<TagCounts | null> {
  return countsSnapshot.load(force).then((cached) => cached?.counts ?? null);
}
