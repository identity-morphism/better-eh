/**
 * Local tag index used for search suggestions.
 *
 * The vocabulary comes from the community-maintained EhTagTranslation database (the same source
 * used by E-Hentai's translation userscripts). Only namespace and tag names are kept: the full
 * database is several megabytes, while the gzipped text index is a few hundred KB. It is cached in
 * userscript storage, so suggestions work offline after the first successful download. A generated
 * core vocabulary is embedded in the bundle as a synchronous fallback until that download lands.
 * Gallery-popularity counts are downloaded separately (see `counts.ts`) and attached when the index
 * is loaded.
 */

import { createEmitter } from "../emitter";
import { compareStrings, isRecord } from "../guards";
import { log, warn } from "../log";
import { STORAGE_KEYS } from "../storage-keys";
import { createStore } from "../store";
import { CORE_COUNTS_TEXT, CORE_VOCABULARY_TEXT } from "./core-vocabulary";
import { getTagCounts, loadTagCounts, onTagCountsChange } from "./counts";
import { ASSET_RETRY_MS, ASSET_TIMEOUT_MS, ASSET_TTL_MS, assetUrls, fetchAsset } from "./mirror";
import type { NamespaceId, TagNamespace } from "./model";
import { normaliseTagKey, TAG_NAMESPACES, tagIdentityFromFolded } from "./model";
import type { CachedSnapshot } from "./snapshot";
import { createSnapshot } from "./snapshot";
import type { TagCounts } from "./text-codec";
import { decodeTagCountsText, decodeTagVocabularyText } from "./text-codec";
import { cleanTagKeys, vocabularyGroups } from "./vocabulary";

const INDEX_URLS = assetUrls("tag-index.txt.gz");

export interface TagEntry {
  readonly ns: TagNamespace;
  readonly key: string;
  readonly folded: string;
  /** Gallery count from the popularity snapshot; 0 when no snapshot is available. */
  count: number;
}

export interface TagIndex {
  readonly entries: readonly TagEntry[];
  /**
   * Build stamp of the vocabulary: the asset header time after a download, the stored time after a
   * storage reload (the snapshot's freshness stamp rides in the stored record, not here).
   * Informational only; nothing outside this module reads it.
   */
  readonly updated: number;
  readonly byNamespace: ReadonlyMap<NamespaceId, readonly TagEntry[]>;
  /** Largest popularity count in the snapshot, used to normalize ranking. */
  readonly maxCount: number;
}

interface StoredIndex {
  readonly updated: number;
  readonly payload: Record<string, unknown>;
}

/** A built index together with the popularity snapshot already applied to it. */
interface BoundIndex {
  readonly index: TagIndex;
  readonly counts: TagCounts | null;
}

function isStoredIndex(value: unknown): value is StoredIndex {
  return isRecord(value) && typeof value.updated === "number" && isRecord(value.payload);
}

function decodeStoredIndex(raw: unknown): StoredIndex {
  return isStoredIndex(raw) ? raw : { updated: 0, payload: {} };
}

const indexStore = createStore<StoredIndex>({
  key: STORAGE_KEYS.tagIndex,
  version: 3,
  empty: () => ({ updated: 0, payload: {} }),
  decode: decodeStoredIndex,
});

/**
 * Write the snapshot's counts onto the entries, in place, and return the snapshot's maximum.
 *
 * This is the one popularity attachment: a freshly built index and a refreshed snapshot use the
 * same join, and an index in use keeps its maps while only its counts change. Entries start at
 * zero, so an absent or empty snapshot costs no work at all. The join is exact on the tag identity,
 * so a key shared across namespaces carries each namespace's own count.
 */
function attachCounts(entries: readonly TagEntry[], counts: TagCounts | null): number {
  if (counts === null || counts.max <= 0) {
    return 0;
  }
  const { counts: byId, max } = counts;
  for (const entry of entries) {
    entry.count = byId.get(tagIdentityFromFolded(entry.ns, entry.folded)) ?? 0;
  }
  return max;
}

/** True when a namespace's entries already ascend by key, the order every source produces. */
function keysAreSorted(entries: readonly TagEntry[]): boolean {
  for (let index = 1; index < entries.length; index++) {
    const previous = entries[index - 1];
    const current = entries[index];
    if (previous !== undefined && current !== undefined && previous.key > current.key) {
      return false;
    }
  }
  return true;
}

function buildIndex(
  groups: ReadonlyMap<string, readonly string[]>,
  updated: number,
  counts: TagCounts | null,
): TagIndex {
  const entries: TagEntry[] = [];
  const byNamespace = new Map<NamespaceId, TagEntry[]>();

  for (const namespace of TAG_NAMESPACES) {
    const keys = groups.get(namespace.id);
    if (!keys || keys.length === 0) {
      continue;
    }
    const scoped: TagEntry[] = [];
    for (const key of keys) {
      const folded = normaliseTagKey(key);
      const entry: TagEntry = { ns: namespace, key, folded, count: 0 };
      entries.push(entry);
      scoped.push(entry);
    }
    // Every producer (the asset codec, the stored payload, the upstream vocabulary) hands keys
    // over sorted; sorting 45k keys again costs about as much as building the rest of the index.
    if (!keysAreSorted(scoped)) {
      scoped.sort((a, b) => compareStrings(a.key, b.key));
    }
    byNamespace.set(namespace.id, scoped);
  }

  const maxCount = attachCounts(entries, counts);
  return {
    entries,
    updated,
    byNamespace,
    maxCount,
  };
}

/** Build an index from already-cleaned namespace groups. */
function buildTagIndexFromGroups(
  groups: ReadonlyMap<string, readonly string[]>,
  updated: number,
  counts: TagCounts | null,
): TagIndex {
  const index = buildIndex(groups, updated, counts);
  if (index.entries.length === 0) {
    throw new Error("Tag database is empty");
  }
  return index;
}

/** Build an index from the raw EhTagTranslation `db.html.json` payload. */
export function buildTagIndex(
  raw: unknown,
  updated = Date.now(),
  counts: TagCounts | null = null,
): TagIndex {
  return buildTagIndexFromGroups(vocabularyGroups(raw), updated, counts);
}

/** The stored form of an index: namespace id to its cleaned keys. */
function encodeIndex(index: TagIndex): Record<string, string[]> {
  const payload: Record<string, string[]> = {};
  for (const [id, entries] of index.byNamespace) {
    payload[id] = entries.map((entry) => entry.key);
  }
  return payload;
}

/** Rebuild an index from stored keys; returns `null` when nothing usable is left. */
function decodeIndex(
  payload: Record<string, unknown>,
  updated: number,
  counts: TagCounts | null,
): TagIndex | null {
  const groups = new Map<string, readonly string[]>();
  for (const [id, keys] of Object.entries(payload)) {
    if (Array.isArray(keys)) {
      groups.set(id, cleanTagKeys(keys.filter((key): key is string => typeof key === "string")));
    }
  }

  const index = buildIndex(groups, updated, counts);
  return index.entries.length === 0 ? null : index;
}

/** Attach a refreshed snapshot to an index already in use, preserving its maps and entry order. */
function withTagCounts(current: TagIndex, counts: TagCounts | null): TagIndex {
  if (counts === null || counts.max <= 0) {
    return current;
  }
  const maxCount = attachCounts(current.entries, counts);
  return { ...current, maxCount };
}

function decodeIndexCache(stored: StoredIndex): CachedSnapshot<BoundIndex> | null {
  const counts = getTagCounts();
  const index = decodeIndex(stored.payload, stored.updated, counts);
  return index ? { value: { index, counts }, updated: stored.updated } : null;
}

export interface CoreTagData {
  readonly groups: ReadonlyMap<string, readonly string[]>;
  /** The counts for the selected tags, or null when the generated payload is empty. */
  readonly counts: TagCounts | null;
}

let coreData: CoreTagData | null | undefined;

/** The embedded namespaces, keys and popularity, or null when a payload is corrupt. */
export function coreTagData(): CoreTagData | null {
  if (coreData !== undefined) {
    return coreData;
  }
  let groups: ReadonlyMap<string, readonly string[]>;
  try {
    groups = decodeTagVocabularyText(CORE_VOCABULARY_TEXT).groups;
  } catch {
    coreData = null;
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
  coreData = { groups, counts };
  return coreData;
}

/** Forget the decoded core; the next read decodes the embedded payloads again. */
function resetCoreTagData(): void {
  coreData = undefined;
}

/** The embedded vocabulary and its generated popularity; built on first use, never persisted. */
let core: TagIndex | null | undefined;
let coreCounts: TagCounts | null = null;

function coreIndex(): TagIndex | null {
  if (core === undefined) {
    const generated = coreTagData();
    const counts = getTagCounts() ?? generated?.counts ?? null;
    core = generated === null ? null : buildTagIndexFromGroups(generated.groups, 0, counts);
    coreCounts = counts;
  }
  return core;
}

async function fetchIndex(): Promise<BoundIndex> {
  const { value } = await fetchAsset(INDEX_URLS, decodeTagVocabularyText, {
    label: "Tag index mirror",
    timeoutMs: ASSET_TIMEOUT_MS,
  });
  const { groups, header } = value;
  const counts = getTagCounts();
  const index = buildTagIndexFromGroups(groups, header.builtMs, counts);
  log(`Tag index downloaded: ${index.entries.length} tags`);
  return { index, counts };
}

const indexSnapshot = createSnapshot<StoredIndex, BoundIndex>({
  label: "tag index",
  ttlMs: ASSET_TTL_MS,
  retryMs: ASSET_RETRY_MS,
  store: indexStore,
  decodeStored: decodeIndexCache,
  encodeStored: (bound, updated) => ({ updated, payload: encodeIndex(bound.index) }),
  download: fetchIndex,
  onError: "throw",
});

/** The embedded core's own change channel; the full index has the snapshot's. */
const coreChanges = createEmitter<void>();

/** Subscribe to a newly served index: a fresh download or a refreshed popularity snapshot. */
export function onTagIndexChange(listener: () => void): () => void {
  const offSnapshot = indexSnapshot.onChange(listener);
  const offCore = coreChanges.subscribe(listener);
  return () => {
    offSnapshot();
    offCore();
  };
}

function applyTagCounts(counts: TagCounts): void {
  const current = indexSnapshot.get();
  if (current !== null && current.counts !== counts) {
    const next = withTagCounts(current.index, counts);
    if (next !== current.index) {
      indexSnapshot.publish({ index: next, counts });
    }
  }

  // Without a full index the core is what suggestions rank, so a refresh must reach it too. While
  // the full index is served the core is only kept current for a later reset.
  if (core !== undefined && core !== null && coreCounts !== counts) {
    const next = withTagCounts(core, counts);
    if (next !== core) {
      core = next;
      coreCounts = counts;
      if (current === null) {
        coreChanges.emit();
      }
    }
  }
}

onTagCountsChange(applyTagCounts);

/**
 * The cached full index or, until one is downloaded, the embedded core. Reads local data only;
 * never touches the network.
 */
export function getTagIndex(): TagIndex | null {
  return indexSnapshot.get()?.index ?? coreIndex();
}

/**
 * Forget the in-memory index; the next read consults storage again. The embedded core remains
 * available.
 */
export function resetTagIndex(): void {
  indexSnapshot.reset();
  core = undefined;
  coreCounts = null;
  resetCoreTagData();
}

/** Drop the downloaded index from memory and userscript storage; the embedded core remains. */
export function clearTagIndexCache(): void {
  indexSnapshot.clear();
}

/**
 * Return the index, downloading it when no local copy exists. A stale local copy is served
 * immediately and refreshed in the background so opening the search field never waits on the CDN.
 * Without any cache the embedded core is served at once and the full download continues in the
 * background. A forced load always awaits the download and throws when it fails.
 */
export async function loadTagIndex(force = false): Promise<TagIndex> {
  // The counts snapshot resolves with its cached value on failure, so this never rejects;
  // a failed refresh is already warned by the snapshot itself.
  void loadTagCounts();

  if (!force) {
    const cached = indexSnapshot.get();
    if (cached) {
      const loaded = await indexSnapshot.load(false);
      return loaded?.index ?? cached.index;
    }

    const fallback = coreIndex();
    if (fallback) {
      void indexSnapshot.load(false).catch((error: unknown) => {
        warn("Tag index background download failed", error);
      });
      return fallback;
    }
  }

  const loaded = await indexSnapshot.load(force);
  if (!loaded) {
    throw new Error("Could not load the tag index");
  }
  return loaded.index;
}
