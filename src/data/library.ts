/**
 * Library: one versioned record per gallery.
 *
 * The record generalises the old resume store (`eh:resume:v1`), which knew only the page a reader
 * stopped on. A library entry also carries the gallery's title, cover and page count, when it was
 * first seen, and reserved room for a read-later queue, so search results, favorites and the
 * Continue popover can all describe reading state from one place. The 30-day resume window still
 * derives from `lastReadAt`; what grew is the store's own bound (see {@link LIBRARY_LIMIT}).
 *
 * The parsed store is cached after the first read and updated in place by every write, so a page
 * turn costs one storage write instead of a storage read, a re-normalisation of every entry, and
 * then the same write. Cross-tab writes become visible on reload, like the usage store.
 */

import type { Unsubscribe } from "../emitter";
import { createEmitter } from "../emitter";
import { DAY_MS, isRecord } from "../guards";
import { parseCounterTotal } from "../parse/helpers";
import { galleryIdentity } from "../parse/url";
import { STORAGE_KEYS } from "../storage-keys";
import { createStore, gmStorage } from "../store";

const VERSION = 1;

/** How long a saved page stays offerable as a resume, measured from `lastReadAt`. */
export const RESUME_TTL_MS = 30 * DAY_MS;

/**
 * The library's own bound. This replaces the resume store's 100-entry cap: records are the library
 * now, not just a resume hint, so the bound is roomier while still keeping userscript storage
 * finite.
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
}

/** Every valid library entry by gallery key, read from storage exactly once. */
export type LibrarySnapshot = ReadonlyMap<string, LibraryEntry>;

/** The resume record shape the pre-library store handed its callers. */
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

/** Stable gallery identity from its `/g/<gid>/<token>/` URL. */
export function galleryKey(galleryUrl: string): string | null {
  const identity = galleryIdentity(galleryUrl);
  return identity === null ? null : `${identity.gid}/${identity.token}`;
}

/** Library key for a parsed identity (a list item carries both halves). */
export function libraryKey(gid: string, token: string): string {
  return `${gid}/${token}`;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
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
 * gallery it may not describe. A bad `lastPage`, by contrast, costs only the saved page — the entry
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

const libraryStore = createStore<Record<string, LibraryEntry>>(
  { key: STORAGE_KEYS.library, version: VERSION, empty: () => ({}), decode: decodeLibrary },
  gmStorage(),
);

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

/** When an entry was last touched, for ordering and eviction. */
function lastActivity(entry: LibraryEntry): number {
  return Math.max(entry.lastReadAt ?? 0, entry.firstSeenAt);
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
  const key = galleryKey(galleryUrl);
  if (key === null || page.pageUrl === "") {
    return;
  }
  const entries = readAll();
  const [gid, token] = key.split("/");
  if (gid === undefined || token === undefined) {
    return;
  }
  const existing = entries.get(key);
  const entry: LibraryEntry =
    existing === undefined ? { gid, token, firstSeenAt: now } : copyEntry(existing);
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
  entries.set(key, entry);
  writeAll(entries);
}

/** Keep a gallery's title, cover and page count, without touching its reading position. */
export function rememberGallery(galleryUrl: string, meta: GalleryMeta, now = Date.now()): void {
  const key = galleryKey(galleryUrl);
  if (key === null) {
    return;
  }
  const entries = readAll();
  const [gid, token] = key.split("/");
  if (gid === undefined || token === undefined) {
    return;
  }
  const existing = entries.get(key);
  const entry: LibraryEntry =
    existing === undefined ? { gid, token, firstSeenAt: now } : copyEntry(existing);
  applyMeta(entry, meta);
  entries.set(key, entry);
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

/** Forget the saved page for one gallery; a queued record (when one exists) survives. */
export function clearResumeForKey(key: string): void {
  const entries = readAll();
  if (!entries.delete(key)) {
    return;
  }
  writeAll(entries);
  notifyLibraryChanged();
}

/** Forget the saved page for one gallery. */
export function clearResume(galleryUrl: string): void {
  const key = galleryKey(galleryUrl);
  if (key !== null) {
    clearResumeForKey(key);
  }
}

/** Forget every library record. */
export function clearLibrary(): void {
  cache = libraryStore.write({}) ? new Map() : null;
  notifyLibraryChanged();
}

/** Galleries with a live resume, newest read first. */
export function continueReading(now = Date.now(), limit = 64): LibraryEntry[] {
  const live = [...readAll().values()]
    .filter((entry) => liveLastPage(entry, now) !== null)
    .map(copyEntry);
  live.sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));
  return live.slice(0, Math.max(0, limit));
}

/** Reading progress as a 0–1 ratio, or null when the page total is unknown. */
export function progressRatio(entry: LibraryEntry, fallbackTotal?: number | null): number | null {
  const total = entry.pageCount ?? fallbackTotal ?? null;
  const num = entry.lastPage?.num;
  if (total === null || total <= 0 || num === undefined) {
    return null;
  }
  return Math.min(1, Math.max(0, num / total));
}
