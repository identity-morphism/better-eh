/**
 * Library: one versioned record per gallery.
 *
 * The record generalises the old resume store (`eh:resume:v1`), which knew only the page a reader
 * stopped on. A library entry also carries the gallery's title, cover and page count, when it was
 * first seen, and reserved room for a read-later queue, so search results, favorites and the
 * Continue popover can all describe reading state from one place. The 30-day resume window still
 * derives from `lastReadAt`; what grew is the store's own bound (see {@link LIBRARY_LIMIT}).
 *
 * Legacy resume entries migrate on first read: the old key is folded into the library store and
 * removed, so no reader loses a saved position when they update.
 */

import type { Unsubscribe } from "../emitter";
import { createEmitter } from "../emitter";
import { isRecord } from "../guards";
import { galleryHref, galleryIdentity } from "../parse/url";
import { createStore, gmStorage } from "../store";

const LIBRARY_KEY = "eh:library:v1";
const LEGACY_RESUME_KEY = "eh:resume:v1";
const VERSION = 1;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a saved page stays offerable as a resume, measured from `lastReadAt`. */
export const RESUME_TTL_MS = 30 * DAY_MS;

/**
 * The library's own bound. This replaces the resume store's 100-entry cap: records are the library
 * now, not just a resume hint, so the bound is roomier while still keeping userscript storage
 * finite.
 */
export const LIBRARY_LIMIT = 1024;

/** @deprecated The library bound; kept so resume callers read the same number they always did. */
export const RESUME_LIMIT = LIBRARY_LIMIT;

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
  /** Reserved for the read-later queue; no surface writes it yet. */
  queuedAt?: number;
}

/** Every valid library entry by gallery key, read from storage exactly once. */
export type LibrarySnapshot = ReadonlyMap<string, LibraryEntry>;

/** The resume record shape the pre-library store handed its callers. */
export interface ResumeEntry {
  /** Viewer URL that reopens the page. */
  pageUrl: string;
  pageNum: number;
  /** The site's "N / M" counter, shown on the resume control. */
  counterText: string;
  savedAt: number;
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

/** The gallery address an entry names, for callers that only hold the record. */
export function entryHref(entry: LibraryEntry): string {
  return galleryHref(entry);
}

/** Page total carried by a site "N / M" counter, or null when it carries none. */
export function parseCounterTotal(counterText: string): number | null {
  const match = /\/\s*([\d,]+)\s*$/.exec(counterText);
  if (match?.[1] === undefined) {
    return null;
  }
  const total = Number.parseInt(match[1].replaceAll(",", ""), 10);
  return Number.isFinite(total) && total > 0 ? total : null;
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
 * Only known fields survive, and the identity falls back to the key it was stored under, so a
 * record written before it carried `gid`/`token` (or with them stripped) still loads.
 */
function normalizeEntry(key: string, value: unknown): LibraryEntry | null {
  if (!isRecord(value) || !isFiniteNumber(value.firstSeenAt)) {
    return null;
  }
  const [keyGid, keyToken] = key.split("/");
  const gid = typeof value.gid === "string" && value.gid !== "" ? value.gid : keyGid;
  const token = typeof value.token === "string" && value.token !== "" ? value.token : keyToken;
  if (gid === undefined || token === undefined || gid === "" || token === "") {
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
  const lastPage = value.lastPage;
  if (lastPage !== undefined && !isLastPage(lastPage)) {
    return null;
  }
  if (isLastPage(lastPage)) {
    entry.lastPage = {
      url: lastPage.url,
      num: lastPage.num,
      counter: lastPage.counter,
      at: lastPage.at,
    };
  }
  if (isFiniteNumber(value.lastReadAt)) {
    entry.lastReadAt = value.lastReadAt;
  }
  if (isFiniteNumber(value.queuedAt)) {
    entry.queuedAt = value.queuedAt;
  }
  return entry;
}

const libraryStore = createStore<Record<string, unknown>>(
  { key: LIBRARY_KEY, version: VERSION, empty: () => ({}), guard: isRecord },
  gmStorage(),
);

const legacyResumeStore = createStore<Record<string, unknown>>(
  { key: LEGACY_RESUME_KEY, version: VERSION, empty: () => ({}), guard: isRecord },
  gmStorage(),
);

function isLegacyEntry(value: unknown): value is ResumeEntry {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.pageUrl === "string" &&
    value.pageUrl !== "" &&
    isFiniteNumber(value.pageNum) &&
    typeof value.counterText === "string" &&
    isFiniteNumber(value.savedAt)
  );
}

/** Fold one legacy resume record into library shape. */
function migratedEntry(key: string, legacy: ResumeEntry): LibraryEntry | null {
  const [gid, token] = key.split("/");
  if (gid === undefined || token === undefined || gid === "" || token === "") {
    return null;
  }
  const pageCount = parseCounterTotal(legacy.counterText);
  return {
    gid,
    token,
    ...(pageCount === null ? {} : { pageCount }),
    lastPage: {
      url: legacy.pageUrl,
      num: legacy.pageNum,
      counter: legacy.counterText,
      at: legacy.savedAt,
    },
    firstSeenAt: legacy.savedAt,
    lastReadAt: legacy.savedAt,
  };
}

/** When an entry was last touched, for ordering and eviction. */
function lastActivity(entry: LibraryEntry): number {
  return Math.max(entry.lastReadAt ?? 0, entry.queuedAt ?? 0, entry.firstSeenAt);
}

/** Read every stored entry, migrating the legacy resume store on first read. */
function readAll(): Map<string, LibraryEntry> {
  const entries = new Map<string, LibraryEntry>();
  for (const [key, value] of Object.entries(libraryStore.read())) {
    const entry = normalizeEntry(key, value);
    if (entry !== null) {
      entries.set(libraryKey(entry.gid, entry.token), entry);
    }
  }

  const legacy = legacyResumeStore.read();
  const migrated: LibraryEntry[] = [];
  for (const [key, value] of Object.entries(legacy)) {
    if (!isLegacyEntry(value)) {
      continue;
    }
    const entry = migratedEntry(key, value);
    if (entry !== null) {
      migrated.push(entry);
    }
  }
  if (migrated.length > 0) {
    for (const entry of migrated) {
      const key = libraryKey(entry.gid, entry.token);
      const current = entries.get(key);
      // A library record written after the legacy save wins; migration never rewinds a reader.
      if (current?.lastPage === undefined || (entry.lastPage?.at ?? 0) > current.lastPage.at) {
        entries.set(key, entry);
      }
    }
    writeAll(entries);
    // Storage writes swallow failures (see store.ts), so the legacy key is removed only once a
    // re-read proves the migrated records actually persisted. A refused write keeps the legacy
    // data for the next read to retry instead of deleting the only copy.
    const persisted = libraryStore.read();
    if (migrated.every((entry) => libraryKey(entry.gid, entry.token) in persisted)) {
      legacyResumeStore.remove();
    }
  }
  return entries;
}

/** Persist the entries, evicting the least recently touched beyond the library bound. */
function writeAll(entries: Map<string, LibraryEntry>): void {
  let values = [...entries.values()];
  if (values.length > LIBRARY_LIMIT) {
    values.sort((a, b) => lastActivity(b) - lastActivity(a));
    values = values.slice(0, LIBRARY_LIMIT);
  }
  const store: Record<string, LibraryEntry> = {};
  for (const entry of values) {
    store[libraryKey(entry.gid, entry.token)] = entry;
  }
  libraryStore.write(store);
}

/**
 * Every library entry, keyed by `<gid>/<token>`.
 *
 * One storage read for a whole render: a list takes one snapshot and hands it to every card,
 * instead of each card re-reading and re-parsing the store. Entries are fresh copies, so a caller
 * may keep the snapshot while the store moves on.
 */
export function snapshot(): LibrarySnapshot {
  return readAll();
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
  return key === null ? null : (readAll().get(key) ?? null);
}

/** The save position for this gallery, or null when absent or outside the resume window. */
export function getResume(galleryUrl: string, now = Date.now()): ResumeEntry | null {
  const lastPage = liveLastPage(getLibraryEntry(galleryUrl), now);
  return lastPage === null
    ? null
    : {
        pageUrl: lastPage.url,
        pageNum: lastPage.num,
        counterText: lastPage.counter,
        savedAt: lastPage.at,
      };
}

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
  page: Omit<ResumeEntry, "savedAt"> & GalleryMeta,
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
  const entry: LibraryEntry = entries.get(key) ?? { gid, token, firstSeenAt: now };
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

/** Record the current page; the resume store's original entry point, kept for its callers. */
export function saveResume(
  galleryUrl: string,
  entry: Omit<ResumeEntry, "savedAt">,
  now = Date.now(),
  meta: GalleryMeta = {},
): void {
  recordProgress(galleryUrl, { ...entry, ...meta }, now);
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
  const entry: LibraryEntry = entries.get(key) ?? { gid, token, firstSeenAt: now };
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
  const entry = entries.get(key);
  if (entry === undefined) {
    return;
  }
  delete entry.lastPage;
  delete entry.lastReadAt;
  if (entry.queuedAt === undefined) {
    entries.delete(key);
  } else {
    entries.set(key, entry);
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
  libraryStore.write({});
  notifyLibraryChanged();
}

/** Galleries with a live resume, newest read first. */
export function continueReading(now = Date.now(), limit = 64): LibraryEntry[] {
  const live = [...readAll().values()].filter((entry) => liveLastPage(entry, now) !== null);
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
