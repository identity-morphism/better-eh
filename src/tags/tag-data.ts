/**
 * Tag vocabulary and popularity: the remote assets, their cache policy, and the built index.
 *
 * Both datasets are gzipped plain text published in this repository (`assets/`), downloaded over
 * plain `fetch` from two mirrors, cached in userscript storage, and served synchronously once
 * known; weekly data refreshes therefore need no userscript release. Freshness runs from when an
 * asset was stored (seven-day TTL), never from its header `built=` stamp, which stays inside the
 * value as an informational record. The bundle embeds a generated core of popular tags as the
 * synchronous fallback until the first download lands; popularity counts attach to entries by exact
 * namespace+key identity and rebind in place when a refreshed snapshot arrives.
 */

import { createEmitter } from "../emitter";
import { compareStrings, isRecord } from "../guards";
import { log, warn } from "../log";
import { STORAGE_KEYS } from "../storage-keys";
import type { Store } from "../store";
import { createStore } from "../store";
import { CORE_COUNTS_TEXT, CORE_VOCABULARY_TEXT } from "./core-vocabulary";
import type { NamespaceId, TagNamespace } from "./model";
import { cleanTagKeys, normaliseTagKey, TAG_NAMESPACES, tagNamespace } from "./model";
import type { TagCounts } from "./text-codec";
import { decodeTagCountsText, decodeTagVocabularyText } from "./text-codec";

// ---------------------------------------------------------------------------
// Remote assets: mirror hosts, fetch policy, refresh cadence
// ---------------------------------------------------------------------------

/** How long a downloaded asset is trusted before a refresh is attempted. */
const ASSET_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** How long a failed or completed refresh suppresses the next attempt. */
const ASSET_RETRY_MS = 60 * 60 * 1000;

/** Per-mirror deadline for one asset download attempt. */
export const ASSET_TIMEOUT_MS = 12_000;

const DATA_REPO = "identity-morphism/better-eh";

/** The mirrors for one asset in `assets/`, in preference order. */
export function assetUrls(name: string): readonly [string, string] {
  return [
    `https://raw.githubusercontent.com/${DATA_REPO}/master/assets/${name}`,
    `https://cdn.jsdelivr.net/gh/${DATA_REPO}@master/assets/${name}`,
  ];
}

/** Both assets are a few hundred KB gzipped; anything past this is a bad mirror, not a download. */
const MAX_ASSET_BYTES = 2 * 1024 * 1024;

/** Decompressed ceiling for one asset: the real index expands to roughly a megabyte of text. */
const MAX_DECOMPRESSED_BYTES = 8 * 1024 * 1024;

/** Read a response body up to `limit` bytes, or null when it declares or delivers more. */
async function readCapped(response: Response, limit: number): Promise<Uint8Array | null> {
  if (Number(response.headers.get("content-length") ?? "0") > limit) {
    return null;
  }
  if (response.body === null) {
    const buffer = await response.arrayBuffer();
    return buffer.byteLength > limit ? null : new Uint8Array(buffer);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let read = await reader.read();
  while (!read.done) {
    total += read.value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(read.value);
    read = await reader.read();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Gunzip an asset body to text. Present in Bun and every evergreen browser.
 *
 * The compressed cap does not bound expansion, so the decompressed stream is capped here too: a
 * hostile or broken mirror cannot OOM the tab with a gzip bomb that still structurally decodes.
 * Exceeding the cap throws, and `fetchAsset` skips that mirror.
 */
export async function gunzipText(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MAX_DECOMPRESSED_BYTES) {
      await reader.cancel();
      throw new Error(`gunzipped asset exceeds ${MAX_DECOMPRESSED_BYTES} bytes`);
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(buffer);
}

export interface AssetOptions {
  /** Sentence the per-mirror warnings start with, e.g. `"Tag count mirror"`. */
  label: string;
  /** Per-attempt deadline; every caller bounds the request. */
  timeoutMs: number;
}

/**
 * Download one gzipped text asset from the first mirror whose bytes gunzip and decode.
 *
 * A mirror that answers with an HTTP error, invalid gzip, a malformed payload or a network failure
 * is logged and skipped, so one blocked host cannot take the dataset down. Throws when every mirror
 * fails.
 */
export async function fetchAsset<T>(
  urls: readonly string[],
  decode: (text: string) => T | Promise<T>,
  { label, timeoutMs }: AssetOptions,
): Promise<{ value: T; text: string }> {
  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        cache: "no-cache",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { accept: "application/octet-stream" },
        signal: controller.signal,
      });
      if (!response.ok) {
        warn(`${label} returned ${response.status}`, url);
        continue;
      }
      const bytes = await readCapped(response, MAX_ASSET_BYTES);
      if (bytes === null) {
        warn(`${label} is larger than ${MAX_ASSET_BYTES} bytes`, url);
        continue;
      }
      const text = await gunzipText(bytes);
      const value = await decode(text);
      return { value, text };
    } catch (error) {
      warn(`${label} failed`, url, error);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`Could not download ${label.toLowerCase()}`);
}

// ---------------------------------------------------------------------------
// Cached remote values: freshness, retry window, single flight, cross-tab sync
// ---------------------------------------------------------------------------

/**
 * One reusable policy for a remote value kept in userscript storage.
 *
 * `updated` everywhere here means when the value was stored (downloaded or seeded), and the TTL
 * runs from that moment; an asset's own build stamp rides inside the value. `publish()` keeps the
 * previous stamp, so a rebound value inherits the freshness of what it rebinds. Adapters own the
 * stored payload, how it is decoded, and what a failed download means for their callers.
 */

/** A value read from storage together with the time it was stored. */
interface CachedSnapshot<T> {
  readonly value: T;
  readonly updated: number;
}

interface SnapshotOptions<Stored, T> {
  /** Lower-case name used in log lines, e.g. `"tag counts"`. */
  label: string;
  /** How long a published value is trusted before a refresh is attempted. */
  ttlMs: number;
  /** How long any attempt suppresses the next one. */
  retryMs: number;
  /** What a failed download does: reject the load, or resolve with the cached value. */
  onError: "throw" | "cached";
  /** The adapter's own record store (key, version, decode). */
  store: Store<Stored>;
  /** Decode one stored record; `null` when absent or unusable. */
  decodeStored: (stored: Stored) => CachedSnapshot<T> | null;
  /** Encode a downloaded value for storage. */
  encodeStored: (value: T, updated: number) => Stored;
  /** Download and decode the remote asset. */
  download: () => Promise<T>;
}

export interface Snapshot<T> {
  /**
   * The cached value, reading storage until one is found. Never touches the network, and stops
   * reading storage once a value is known.
   */
  get(): T | null;
  /** When the current value was stored; `0` when nothing has been cached. */
  updated(): number;
  /**
   * Serve a fresh enough cached value immediately and refresh a stale one in the background;
   * download and wait only when there is nothing to serve. `force` always downloads and supersedes
   * an in-flight download.
   */
  load(force?: boolean): Promise<T | null>;
  /** Observe newly downloaded or published values. Returns the unsubscribe function. */
  onChange(listener: (value: T) => void): () => void;
  /** Replace the in-memory value without touching the cache, e.g. after binding a newer sidecar. */
  publish(value: T): void;
  /**
   * Forget the in-memory value and the remembered storage read; the next `get` or `load` consults
   * storage again. A superseded download can no longer publish.
   */
  reset(): void;
  /** Forget the in-memory value and drop the stored record. */
  clear(): void;
}

export function createSnapshot<Stored, T>(options: SnapshotOptions<Stored, T>): Snapshot<T> {
  const { label, ttlMs, retryMs, onError, store, decodeStored, encodeStored, download } = options;

  let current: CachedSnapshot<T> | null = null;
  let cacheRead = false;
  let inFlight: Promise<T | null> | null = null;
  /** Identifies the newest download, so a superseded one cannot publish or clear it. */
  let generation = 0;
  let lastAttempt = 0;
  const listeners = createEmitter<T>();

  /**
   * The synchronous cache read shared by every reader. An empty storage read is retried, so a value
   * written after the first access (by another tab, or a test seeding storage) is still served;
   * once a value is known, storage is not read again.
   */
  function cached(): CachedSnapshot<T> | null {
    if (!cacheRead) {
      current = decodeStored(store.read());
      cacheRead = current !== null;
    }
    return current;
  }

  // Another tab's published value (a finished download or a cleared cache) replaces the
  // in-memory one and supersedes any download this tab still has in flight.
  store.subscribeExternal((stored) => {
    generation++;
    inFlight = null;
    const decoded = decodeStored(stored);
    current = decoded;
    cacheRead = decoded !== null;
    if (decoded !== null) {
      listeners.emit(decoded.value);
    }
  });

  function start(background: boolean): Promise<T | null> {
    const token = ++generation;
    lastAttempt = Date.now();

    // Start the request in this tick; a synchronous throw from an adapter is still a rejection.
    let request: Promise<T>;
    try {
      request = download();
    } catch (error) {
      request = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }

    const pending = request
      .then((value) => {
        if (token !== generation) {
          return cached()?.value ?? value;
        }
        // Freshness runs from when the value was stored, not from the asset's build stamp: an
        // asset built longer ago than the TTL is still the newest the mirror has, so judging by
        // build time would re-download the identical bytes on every retry window, forever.
        const updated = Date.now();
        current = { value, updated };
        cacheRead = true;
        store.write(encodeStored(value, updated));
        listeners.emit(value);
        return value;
      })
      .catch((error: unknown) => {
        if (onError === "cached") {
          if (token === generation) {
            warn(`${label} refresh failed`, error);
          }
          return cached()?.value ?? null;
        }
        throw error;
      })
      .finally(() => {
        if (token === generation) {
          inFlight = null;
        }
      });

    inFlight = pending;
    if (background) {
      void pending.catch((error: unknown) => {
        warn(`Background ${label} refresh failed`, error);
      });
    }
    return pending;
  }

  function loadFromCache(force = false): Promise<T | null> {
    const cachedValue = cached();
    const now = Date.now();

    if (force) {
      return start(false);
    }
    if (cachedValue) {
      if (now - cachedValue.updated <= ttlMs) {
        return Promise.resolve(cachedValue.value);
      }
      if (inFlight || now - lastAttempt <= retryMs) {
        return Promise.resolve(cachedValue.value);
      }
      void start(true);
      return Promise.resolve(cachedValue.value);
    }
    if (inFlight) {
      return inFlight;
    }
    return start(false);
  }

  function reset(): void {
    generation++;
    current = null;
    cacheRead = false;
    inFlight = null;
    lastAttempt = 0;
  }

  return {
    get(): T | null {
      return cached()?.value ?? null;
    },

    updated(): number {
      return cached()?.updated ?? 0;
    },

    load: loadFromCache,

    onChange(listener: (value: T) => void): () => void {
      return listeners.subscribe(listener);
    },

    publish(value: T): void {
      const known = cached();
      current = { value, updated: known?.updated ?? Date.now() };
      cacheRead = true;
      listeners.emit(value);
    },

    reset,

    clear(): void {
      reset();
      store.remove();
    },
  };
}

// ---------------------------------------------------------------------------
// Upstream vocabulary payloads
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Popularity counts: cached remote asset
// ---------------------------------------------------------------------------

interface StoredCounts {
  readonly updated: number;
  /** Tag identity to gallery count, as plain JSON. */
  readonly payload: Record<string, number>;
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

const countsStore = createStore<StoredCounts>({
  key: STORAGE_KEYS.tagCounts,
  version: 4,
  empty: () => ({ updated: 0, payload: {} }),
  decode: decodeStoredCounts,
});

function decodeCountsCache(stored: StoredCounts): CachedSnapshot<TagCounts> | null {
  if (Object.keys(stored.payload).length === 0) {
    return null;
  }
  const counts = new Map(Object.entries(stored.payload));
  const max = Math.max(0, ...counts.values());
  return { value: { counts, max }, updated: stored.updated };
}

async function fetchCounts(): Promise<TagCounts> {
  const { value } = await fetchAsset(assetUrls("tag-counts.txt.gz"), decodeTagCountsText, {
    label: "Tag count mirror",
    timeoutMs: ASSET_TIMEOUT_MS,
  });
  log(`Tag counts refreshed: ${value.snapshot.counts.size} tags`);
  return value.snapshot;
}

const countsSnapshot = createSnapshot<StoredCounts, TagCounts>({
  label: "tag counts",
  ttlMs: ASSET_TTL_MS,
  retryMs: ASSET_RETRY_MS,
  store: countsStore,
  decodeStored: decodeCountsCache,
  encodeStored: (counts, updated) => ({
    updated,
    payload: Object.fromEntries(counts.counts),
  }),
  download: fetchCounts,
  onError: "cached",
});

/** The best synchronous snapshot: only data downloaded and cached earlier. */
export function getTagCounts(): TagCounts | null {
  return countsSnapshot.get();
}

/** Forget the in-memory counts; the next read consults storage again. */
export function resetTagCounts(): void {
  countsSnapshot.reset();
}

/** Drop the downloaded popularity snapshot from memory and userscript storage. */
export function clearTagCountsCache(): void {
  countsSnapshot.clear();
}

/**
 * Return the cached snapshot, fetching the remote asset when the local copy is stale or absent.
 * Callers generally invoke this in the background while suggestions use {@link getTagCounts}.
 */
export function loadTagCounts(force = false): Promise<TagCounts | null> {
  return countsSnapshot.load(force);
}

// ---------------------------------------------------------------------------
// The vocabulary index: build, cache, core fallback
// ---------------------------------------------------------------------------

export interface TagEntry {
  readonly ns: TagNamespace;
  readonly key: string;
  readonly folded: string;
  /** Gallery count from the popularity snapshot; 0 when no snapshot is available. */
  count: number;
}

export interface TagIndex {
  readonly entries: readonly TagEntry[];
  readonly byNamespace: ReadonlyMap<NamespaceId, readonly TagEntry[]>;
  /** Largest popularity count in the snapshot, used to normalize ranking. */
  readonly maxCount: number;
}

interface StoredIndex {
  readonly updated: number;
  readonly payload: Record<string, unknown>;
}

function isStoredIndex(value: unknown): value is StoredIndex {
  return isRecord(value) && typeof value.updated === "number" && isRecord(value.payload);
}

const indexStore = createStore<StoredIndex>({
  key: STORAGE_KEYS.tagIndex,
  version: 3,
  empty: () => ({ updated: 0, payload: {} }),
  decode: (raw) => (isStoredIndex(raw) ? raw : { updated: 0, payload: {} }),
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
    entry.count = byId.get(`${entry.ns.id}\u0000${entry.folded}`) ?? 0;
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
    byNamespace,
    maxCount,
  };
}

/** Build an index from already-cleaned namespace groups. */
function buildTagIndexFromGroups(
  groups: ReadonlyMap<string, readonly string[]>,
  counts: TagCounts | null,
): TagIndex {
  const index = buildIndex(groups, counts);
  if (index.entries.length === 0) {
    throw new Error("Tag database is empty");
  }
  return index;
}

/** Build an index from the raw EhTagTranslation `db.html.json` payload. */
export function buildTagIndex(raw: unknown, counts: TagCounts | null = null): TagIndex {
  return buildTagIndexFromGroups(vocabularyGroups(raw), counts);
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
function decodeIndex(payload: Record<string, unknown>, counts: TagCounts | null): TagIndex | null {
  const groups = new Map<string, readonly string[]>();
  for (const [id, keys] of Object.entries(payload)) {
    if (Array.isArray(keys)) {
      groups.set(id, cleanTagKeys(keys.filter((key): key is string => typeof key === "string")));
    }
  }

  const index = buildIndex(groups, counts);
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

/** The popularity snapshot the served index was last bound to. */
let boundCounts: TagCounts | null = null;

function decodeIndexCache(stored: StoredIndex): CachedSnapshot<TagIndex> | null {
  const counts = getTagCounts();
  const index = decodeIndex(stored.payload, counts);
  if (index === null) {
    return null;
  }
  boundCounts = counts;
  return { value: index, updated: stored.updated };
}

async function fetchIndex(): Promise<TagIndex> {
  const { value } = await fetchAsset(assetUrls("tag-index.txt.gz"), decodeTagVocabularyText, {
    label: "Tag index mirror",
    timeoutMs: ASSET_TIMEOUT_MS,
  });
  const counts = getTagCounts();
  const index = buildTagIndexFromGroups(value.groups, counts);
  boundCounts = counts;
  log(`Tag index downloaded: ${index.entries.length} tags`);
  return index;
}

const indexSnapshot = createSnapshot<StoredIndex, TagIndex>({
  label: "tag index",
  ttlMs: ASSET_TTL_MS,
  retryMs: ASSET_RETRY_MS,
  store: indexStore,
  decodeStored: decodeIndexCache,
  encodeStored: (index, updated) => ({ updated, payload: encodeIndex(index) }),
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
  if (current !== null && boundCounts !== counts) {
    const next = withTagCounts(current, counts);
    if (next !== current) {
      indexSnapshot.publish(next);
      boundCounts = counts;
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

countsSnapshot.onChange(applyTagCounts);

/** The embedded popularity for the selected core tags, or null when the payload is empty. */
function embeddedCoreCounts(): TagCounts | null {
  if (CORE_COUNTS_TEXT === "") {
    return null;
  }
  try {
    return decodeTagCountsText(CORE_COUNTS_TEXT).snapshot;
  } catch {
    return null;
  }
}

/** The embedded vocabulary and its generated popularity; built on first use, never persisted. */
let core: TagIndex | null | undefined;
let coreCounts: TagCounts | null = null;

function coreIndex(): TagIndex | null {
  if (core === undefined) {
    let groups: ReadonlyMap<string, readonly string[]>;
    try {
      groups = decodeTagVocabularyText(CORE_VOCABULARY_TEXT).groups;
    } catch {
      core = null;
      return null;
    }
    const counts = getTagCounts() ?? embeddedCoreCounts();
    core = buildTagIndexFromGroups(groups, counts);
    coreCounts = counts;
  }
  return core;
}

/**
 * The cached full index or, until one is downloaded, the embedded core. Reads local data only;
 * never touches the network.
 */
export function getTagIndex(): TagIndex | null {
  return indexSnapshot.get() ?? coreIndex();
}

/**
 * Forget the in-memory index; the next read consults storage again. The embedded core remains
 * available.
 */
export function resetTagIndex(): void {
  indexSnapshot.reset();
  boundCounts = null;
  core = undefined;
  coreCounts = null;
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
      return loaded ?? cached;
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
  return loaded;
}
