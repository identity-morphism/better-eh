/**
 * Library: one versioned record per gallery.
 *
 * One record per gallery carries the reading position plus the gallery's title, cover and page
 * count, when it was first seen, and an optional read-later queue stamp, so search results,
 * favorites and the Continue popover can all describe reading state from one place. The 30-day
 * resume window derives from `lastReadAt`; the store bound is {@link LIBRARY_LIMIT}.
 *
 * The parsed store is cached after the first read and updated in place by every write, so a page
 * turn costs one storage write instead of a storage read, a re-normalisation of every entry, and
 * then the same write. Writes from other tabs replace the cache through the store's external
 * subscription, so cards and popovers repaint without a reload.
 */

import type { Unsubscribe } from "../emitter";
import { createEmitter } from "../emitter";
import { DAY_MS, isFiniteNumber, isRecord } from "../guards";
import { parseCounterTotal } from "../parse/helpers";
import { galleryIdentity } from "../parse/url";
import { STORAGE_KEYS } from "../storage-keys";
import { createStore } from "../store";

const VERSION = 1;

/** How long a saved page stays offerable as a resume, measured from `lastReadAt`. */
export const RESUME_TTL_MS = 30 * DAY_MS;

/**
 * The library's own bound: records hold reading position, first-seen and read-later stamps for
 * every gallery, and the cap keeps userscript storage finite.
 */
export const LIBRARY_LIMIT = 1024;

/** The last page read in a gallery. */
export interface LibraryLastPage {
  /** Viewer URL that reopens the page. */
  url: string;
  /** 1-based page number. */
  num: number;
  /** The site's "N / M" counter, shown on resume controls. */
  counter: string;
  /** When the page was reached. */
  at: number;
}

/** One gallery's library record, keyed by `<gid>/<token>`. */
export interface LibraryEntry {
  gid: string;
  token: string;
  title?: string;
  cover?: string;
  pageCount?: number;
  lastPage?: LibraryLastPage;
  firstSeenAt: number;
  lastReadAt?: number;
  /** When the gallery was queued to read later; absent while not queued. */
  queuedAt?: number;
}

/** Every valid library entry by gallery key, read from storage exactly once. */
export type LibrarySnapshot = ReadonlyMap<string, LibraryEntry>;

/** One saved reading position: the last page reached in a gallery. */
export interface PageProgress {
  pageUrl: string;
  pageNum: number;
  counterText: string;
}

/** Gallery metadata worth keeping beside the reading position. */
export interface GalleryMeta {
  title?: string | null;
  cover?: string | null;
  pageCount?: number | null;
}

/** A gallery's identity and its library key, parsed once from its URL. */
interface GalleryIdentityWithKey {
  gid: string;
  token: string;
  key: string;
}

function identityOf(galleryUrl: string): GalleryIdentityWithKey | null {
  const identity = galleryIdentity(galleryUrl);
  return identity === null ? null : { ...identity, key: libraryKey(identity.gid, identity.token) };
}

/** Stable gallery identity from its `/g/<gid>/<token>/` URL. */
export function galleryKey(galleryUrl: string): string | null {
  return identityOf(galleryUrl)?.key ?? null;
}

/** Library key for a parsed identity (a list item carries both halves). */
export function libraryKey(gid: string, token: string): string {
  return `${gid}/${token}`;
}

function isLastPage(value: unknown): value is LibraryLastPage {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.url === "string" &&
    value.url !== "" &&
    isFiniteNumber(value.num) &&
    typeof value.counter === "string" &&
    isFiniteNumber(value.at)
  );
}

/**
 * Reduce an unknown stored value to a clean entry, or null when it is not one.
 *
 * Only known fields survive. An entry without valid `gid`/`token` strings is dropped rather than
 * repaired from the key it was stored under: inventing an identity would file the record under a
 * gallery it may not describe. A bad `lastPage`, by contrast, costs only the saved page: the entry
 * and its metadata survive.
 */
function normalizeEntry(value: unknown): LibraryEntry | null {
  if (!isRecord(value) || !isFiniteNumber(value.firstSeenAt)) {
    return null;
  }
  const gid = value.gid;
  const token = value.token;
  if (typeof gid !== "string" || gid === "" || typeof token !== "string" || token === "") {
    return null;
  }
  const entry: LibraryEntry = { gid, token, firstSeenAt: value.firstSeenAt };
  if (typeof value.title === "string" && value.title !== "") {
    entry.title = value.title;
  }
  if (typeof value.cover === "string" && value.cover !== "") {
    entry.cover = value.cover;
  }
  if (isFiniteNumber(value.pageCount) && value.pageCount > 0) {
    entry.pageCount = value.pageCount;
  }
  if (isLastPage(value.lastPage)) {
    entry.lastPage = {
      url: value.lastPage.url,
      num: value.lastPage.num,
      counter: value.lastPage.counter,
      at: value.lastPage.at,
    };
  }
  if (isFiniteNumber(value.lastReadAt)) {
    entry.lastReadAt = value.lastReadAt;
  }
  if (isFiniteNumber(value.queuedAt) && value.queuedAt > 0) {
    entry.queuedAt = value.queuedAt;
  }
  return entry;
}

/** The whole stored record reduced to its valid entries, keyed by each entry's own identity. */
function decodeLibrary(raw: unknown): Record<string, LibraryEntry> {
  if (!isRecord(raw)) {
    return {};
  }
  const entries: Record<string, LibraryEntry> = {};
  for (const value of Object.values(raw)) {
    const entry = normalizeEntry(value);
    if (entry !== null) {
      entries[libraryKey(entry.gid, entry.token)] = entry;
    }
  }
  return entries;
}

const libraryStore = createStore<Record<string, LibraryEntry>>({
  key: STORAGE_KEYS.library,
  version: VERSION,
  empty: () => ({}),
  decode: decodeLibrary,
});

/** The parsed store, read from storage once and kept current by every write. */
let cache: Map<string, LibraryEntry> | null = null;

/** Forget the cached store; tests reseed userscript storage between cases. */
export function resetLibraryCache(): void {
  cache = null;
}

/** A copy whose entry and last page cannot be mutated through the cached store. */
function copyEntry(entry: LibraryEntry): LibraryEntry {
  return entry.lastPage === undefined
    ? { ...entry }
    : { ...entry, lastPage: { ...entry.lastPage } };
}

/** The stored entry for an identity as a fresh mutable copy, or a new record when unseen. */
function mutableEntry(
  entries: Map<string, LibraryEntry>,
  identity: GalleryIdentityWithKey,
  now: number,
): LibraryEntry {
  const existing = entries.get(identity.key);
  return existing === undefined
    ? { gid: identity.gid, token: identity.token, firstSeenAt: now }
    : copyEntry(existing);
}

/** When an entry was last touched, for ordering and eviction. */
function lastActivity(entry: LibraryEntry): number {
  return Math.max(entry.lastReadAt ?? 0, entry.queuedAt ?? 0, entry.firstSeenAt);
}

/** Every stored entry, parsed once and then served from the cache. */
function readAll(): Map<string, LibraryEntry> {
  if (cache !== null) {
    return cache;
  }
  cache = new Map(Object.entries(libraryStore.read()));
  return cache;
}

/**
 * Persist the entries, evicting the least recently touched beyond the library bound.
 *
 * The cached store becomes exactly what was kept, so reads after a write never re-read storage.
 */
function writeAll(entries: Map<string, LibraryEntry>): void {
  let values = [...entries.values()];
  if (values.length > LIBRARY_LIMIT) {
    values.sort((a, b) => lastActivity(b) - lastActivity(a));
    values = values.slice(0, LIBRARY_LIMIT);
  }
  const store: Record<string, LibraryEntry> = {};
  const kept = new Map<string, LibraryEntry>();
  for (const entry of values) {
    const key = libraryKey(entry.gid, entry.token);
    store[key] = entry;
    kept.set(key, entry);
  }
  // A refused write leaves storage authoritative: the next read re-reads it instead of
  // serving state that was never persisted.
  cache = libraryStore.write(store) ? kept : null;
}

/**
 * Every library entry, keyed by `<gid>/<token>`.
 *
 * One storage read for a whole render: a list takes one snapshot and hands it to every card,
 * instead of each card re-reading and re-parsing the store. Entries are fresh copies, so a caller
 * may keep the snapshot while the store moves on.
 */
export function snapshot(): LibrarySnapshot {
  return new Map([...readAll()].map(([key, entry]) => [key, copyEntry(entry)]));
}

/** The last page, while it is still inside the resume window; otherwise null. */
export function liveLastPage(
  entry: LibraryEntry | null | undefined,
  now = Date.now(),
): LibraryLastPage | null {
  if (entry?.lastPage === undefined) {
    return null;
  }
  const readAt = entry.lastReadAt ?? entry.lastPage.at;
  return now - readAt >= RESUME_TTL_MS ? null : entry.lastPage;
}

/** The library record for a gallery URL, or null when the library has never seen it. */
export function getLibraryEntry(galleryUrl: string): LibraryEntry | null {
  const key = galleryKey(galleryUrl);
  const entry = key === null ? undefined : readAll().get(key);
  return entry === undefined ? null : copyEntry(entry);
}

/** The save position for this gallery, or null when absent or outside the resume window. */
function applyMeta(entry: LibraryEntry, meta: GalleryMeta): void {
  if (typeof meta.title === "string" && meta.title !== "") {
    entry.title = meta.title;
  }
  if (typeof meta.cover === "string" && meta.cover !== "") {
    entry.cover = meta.cover;
  }
  if (isFiniteNumber(meta.pageCount) && meta.pageCount > 0) {
    // A gallery's page total never shrinks, and a metadata page count can be an inferred
    // thumbnail count (the parser's fallback when no Length row exists). Never let a later
    // smaller estimate overwrite a total a viewer counter already proved.
    entry.pageCount = Math.max(entry.pageCount ?? 0, meta.pageCount);
  }
}

/** Record the current page, keeping any title/cover the library already knows. */
export function recordProgress(
  galleryUrl: string,
  page: PageProgress & GalleryMeta,
  now = Date.now(),
): void {
  const identity = identityOf(galleryUrl);
  if (identity === null || page.pageUrl === "") {
    return;
  }
  const entries = readAll();
  const entry = mutableEntry(entries, identity, now);
  entry.lastPage = {
    url: page.pageUrl,
    num: page.pageNum,
    counter: page.counterText,
    at: now,
  };
  entry.lastReadAt = now;
  applyMeta(entry, page);
  // The live viewer's counter is authoritative for the total: it refreshes an inferred
  // thumbnail-count estimate, and a counter without a total leaves the stored count alone.
  const counterTotal = parseCounterTotal(page.counterText);
  if (counterTotal !== null) {
    entry.pageCount = counterTotal;
  }
  entries.set(identity.key, entry);
  writeAll(entries);
}

/** Keep a gallery's title, cover and page count, without touching its reading position. */
export function rememberGallery(galleryUrl: string, meta: GalleryMeta, now = Date.now()): void {
  const identity = identityOf(galleryUrl);
  if (identity === null) {
    return;
  }
  const entries = readAll();
  const entry = mutableEntry(entries, identity, now);
  applyMeta(entry, meta);
  entries.set(identity.key, entry);
  writeAll(entries);
}

const libraryChanged = createEmitter<void>();

/** Notify mounted surfaces (cards, the gallery header) after progress is cleared. */
export function subscribeLibrary(listener: () => void): Unsubscribe {
  return libraryChanged.subscribe(listener);
}

function notifyLibraryChanged(): void {
  libraryChanged.emit();
}

// Another tab's write replaces the cached store wholesale (its eviction already ran there),
// and mounted surfaces repaint from the fresh snapshot.
libraryStore.subscribeExternal((record) => {
  cache = new Map(Object.entries(record));
  notifyLibraryChanged();
});

/** Forget every library record. */
export function clearLibrary(): void {
  cache = libraryStore.write({}) ? new Map() : null;
  notifyLibraryChanged();
}

/** The known page total: the record's own count, else the caller's fallback (a list item). */
export function pageTotal(
  entry: LibraryEntry | null | undefined,
  fallbackTotal?: number | null,
): number | null {
  return entry?.pageCount ?? fallbackTotal ?? null;
}

/**
 * One gallery's reading position as a sum type: nothing live to offer, still reading, or finished.
 * Callers switch on `kind` instead of re-deriving liveness, total and ratio.
 */
export type ReadingState =
  | { readonly kind: "none" }
  | {
      readonly kind: "reading";
      readonly lastPage: LibraryLastPage;
      readonly total: number | null;
      readonly ratio: number | null;
    }
  | { readonly kind: "finished"; readonly lastPage: LibraryLastPage; readonly total: number };

/** The reading state for an entry; an expired resume is `none`, however far it got. */
export function readingState(
  entry: LibraryEntry | null | undefined,
  fallbackTotal?: number | null,
  now = Date.now(),
): ReadingState {
  const lastPage = liveLastPage(entry, now);
  if (entry === null || entry === undefined || lastPage === null) {
    return { kind: "none" };
  }
  const total = pageTotal(entry, fallbackTotal);
  if (total !== null && total > 0 && lastPage.num >= total) {
    return { kind: "finished", lastPage, total };
  }
  const ratio =
    total === null || total <= 0 ? null : Math.min(1, Math.max(0, lastPage.num / total));
  return { kind: "reading", lastPage, total, ratio };
}

/** True when the saved page is the gallery's last known page. */
export function isFinished(
  entry: LibraryEntry | null | undefined,
  fallbackTotal?: number | null,
): boolean {
  const total = pageTotal(entry, fallbackTotal);
  const num = entry?.lastPage?.num;
  return total !== null && total > 0 && num !== undefined && num >= total;
}

/** Galleries still being read (live and unfinished), newest read first. */
export function continueReading(now = Date.now(), limit = 64): LibraryEntry[] {
  const live = [...readAll().values()]
    .filter((entry) => readingState(entry, null, now).kind === "reading")
    .map(copyEntry);
  live.sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));
  return live.slice(0, Math.max(0, limit));
}

/** Reading progress as a 0–1 ratio, or null when the page total is unknown. */
export function progressRatio(entry: LibraryEntry, fallbackTotal?: number | null): number | null {
  const total = pageTotal(entry, fallbackTotal);
  const num = entry.lastPage?.num;
  if (total === null || total <= 0 || num === undefined) {
    return null;
  }
  return Math.min(1, Math.max(0, num / total));
}

/** Galleries queued to read later and not yet finished, newest queued first. */
export function readLater(limit = 64): LibraryEntry[] {
  const queued = [...readAll().values()]
    .filter((entry) => entry.queuedAt !== undefined && !isFinished(entry))
    .map(copyEntry);
  queued.sort((a, b) => (b.queuedAt ?? 0) - (a.queuedAt ?? 0));
  return queued.slice(0, Math.max(0, limit));
}

/** Queue or dequeue a gallery; queueing an unseen gallery starts its record. */
export function setQueued(galleryUrl: string, queued: boolean, now = Date.now()): void {
  const identity = identityOf(galleryUrl);
  if (identity === null || (!queued && !readAll().has(identity.key))) {
    return;
  }
  const entries = readAll();
  const entry = mutableEntry(entries, identity, now);
  if (queued) {
    entry.queuedAt = now;
  } else {
    delete entry.queuedAt;
  }
  entries.set(identity.key, entry);
  writeAll(entries);
  notifyLibraryChanged();
}

/**
 * Forget only the saved page for one gallery. The metadata and any read-later queue stamp survive,
 * so removing a gallery from Continue reading never dequeues it.
 */
export function clearReadingProgressForKey(key: string): void {
  const entries = readAll();
  const existing = entries.get(key);
  if (existing?.lastPage === undefined) {
    return;
  }
  const entry = copyEntry(existing);
  delete entry.lastPage;
  delete entry.lastReadAt;
  entries.set(key, entry);
  writeAll(entries);
  notifyLibraryChanged();
}

/**
 * Remember a batch of galleries (one listing render) in a single write. A render that teaches the
 * library nothing new writes nothing, so history restores stay free.
 */
export function rememberGalleries(
  items: ReadonlyArray<{ href: string; meta: GalleryMeta }>,
  now = Date.now(),
): void {
  const entries = readAll();
  let changed = false;
  for (const { href, meta } of items) {
    const identity = identityOf(href);
    if (identity === null) {
      continue;
    }
    const isNew = !entries.has(identity.key);
    const entry = mutableEntry(entries, identity, now);
    const before = { title: entry.title, cover: entry.cover, pageCount: entry.pageCount };
    applyMeta(entry, meta);
    if (
      isNew ||
      entry.title !== before.title ||
      entry.cover !== before.cover ||
      entry.pageCount !== before.pageCount
    ) {
      entries.set(identity.key, entry);
      changed = true;
    }
  }
  if (changed) {
    writeAll(entries);
  }
}

function sameLastPage(a: LibraryLastPage | undefined, b: LibraryLastPage | undefined): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  return a.url === b.url && a.num === b.num && a.counter === b.counter && a.at === b.at;
}

/** Field-by-field sameness, so a merge that changes nothing writes nothing. */
function sameEntry(a: LibraryEntry, b: LibraryEntry): boolean {
  return (
    a.gid === b.gid &&
    a.token === b.token &&
    a.firstSeenAt === b.firstSeenAt &&
    a.title === b.title &&
    a.cover === b.cover &&
    a.pageCount === b.pageCount &&
    a.lastReadAt === b.lastReadAt &&
    a.queuedAt === b.queuedAt &&
    sameLastPage(a.lastPage, b.lastPage)
  );
}

/** What a backup import merged into the library. */
export interface LibraryMergeResult {
  added: number;
  updated: number;
  skipped: number;
}

/**
 * Merge records exported by another browser (or an older backup of this one). Each field group
 * comes from the record that touched it last (metadata and reading position by their own stamps,
 * the queue stamp as a union), so importing an older backup cannot erase newer local progress.
 * Invalid entries are skipped, never repaired.
 */
export function mergeLibraryEntries(raw: readonly unknown[], now = Date.now()): LibraryMergeResult {
  const result: LibraryMergeResult = { added: 0, updated: 0, skipped: 0 };
  const entries = readAll();
  const metaActivity = (entry: LibraryEntry): number =>
    Math.max(entry.lastReadAt ?? 0, entry.firstSeenAt);
  for (const value of raw) {
    const incoming = normalizeEntry(value);
    if (incoming === null) {
      result.skipped += 1;
      continue;
    }
    const key = libraryKey(incoming.gid, incoming.token);
    const existing = entries.get(key);
    if (existing === undefined) {
      if (incoming.firstSeenAt > now) {
        incoming.firstSeenAt = now;
      }
      entries.set(key, incoming);
      result.added += 1;
      continue;
    }
    const metaSource = metaActivity(incoming) >= metaActivity(existing) ? incoming : existing;
    const progressSource =
      (incoming.lastReadAt ?? 0) >= (existing.lastReadAt ?? 0) ? incoming : existing;
    const merged: LibraryEntry = {
      gid: existing.gid,
      token: existing.token,
      firstSeenAt: Math.min(existing.firstSeenAt, incoming.firstSeenAt),
    };
    const metaFallback = metaSource === incoming ? existing : incoming;
    const title = metaSource.title ?? metaFallback.title;
    if (title !== undefined) {
      merged.title = title;
    }
    const cover = metaSource.cover ?? metaFallback.cover;
    if (cover !== undefined) {
      merged.cover = cover;
    }
    const pageCount = Math.max(existing.pageCount ?? 0, incoming.pageCount ?? 0);
    if (pageCount > 0) {
      merged.pageCount = pageCount;
    }
    if (progressSource.lastPage !== undefined) {
      merged.lastPage = { ...progressSource.lastPage };
      if (progressSource.lastReadAt !== undefined) {
        merged.lastReadAt = progressSource.lastReadAt;
      }
    }
    const queuedAt = Math.max(existing.queuedAt ?? 0, incoming.queuedAt ?? 0);
    if (queuedAt > 0) {
      merged.queuedAt = queuedAt;
    }
    if (!sameEntry(merged, existing)) {
      entries.set(key, merged);
      result.updated += 1;
    }
  }
  if (result.added > 0 || result.updated > 0) {
    writeAll(entries);
    notifyLibraryChanged();
  }
  return result;
}

/**
 * When the Watched listing was last shown, for its "new" markers.
 *
 * A gallery is new on Watched when the library first saw it after the previous Watched visit. The
 * stamp advances at the end of a Watched render, so later appends in the same visit still compare
 * against the previous visit, and a history return shows no markers at all.
 */
const seenStore = createStore<number>({
  key: STORAGE_KEYS.watchedSeen,
  version: 1,
  empty: () => 0,
  decode: (raw) => (isFiniteNumber(raw) && raw > 0 ? raw : 0),
});

/** When Watched was last rendered; `0` before the first visit. */
export function watchedSeenAt(): number {
  return seenStore.read();
}

/** Advance the stamp to now; a stamp from this or a later clock never moves backwards. */
export function markWatchedSeen(now = Date.now()): void {
  if (now > seenStore.read()) {
    seenStore.write(now);
  }
}
