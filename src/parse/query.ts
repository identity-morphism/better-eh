import { formatTagToken } from "../tags/model";
import { safeUrl } from "./url";

/** The site's category class tokens: exactly the ten `CATEGORIES` carries. */
export type CategoryClass =
  "ct1" | "ct2" | "ct3" | "ct4" | "ct5" | "ct6" | "ct7" | "ct8" | "ct9" | "cta";

export interface Category {
  bit: number;
  name: string;
  cls: CategoryClass;
  /** Listing path that selects this category. */
  path: string;
}

export const CATEGORIES: readonly Category[] = [
  { bit: 2, name: "Doujinshi", cls: "ct2", path: "/doujinshi" },
  { bit: 4, name: "Manga", cls: "ct3", path: "/manga" },
  { bit: 8, name: "Artist CG", cls: "ct4", path: "/artistcg" },
  { bit: 16, name: "Game CG", cls: "ct5", path: "/gamecg" },
  { bit: 512, name: "Western", cls: "cta", path: "/western" },
  { bit: 256, name: "Non-H", cls: "ct9", path: "/non-h" },
  { bit: 32, name: "Image Set", cls: "ct6", path: "/imageset" },
  { bit: 64, name: "Cosplay", cls: "ct7", path: "/cosplay" },
  { bit: 128, name: "Asian Porn", cls: "ct8", path: "/asianporn" },
  { bit: 1, name: "Misc", cls: "ct1", path: "/misc" },
];

/** Name of the only enabled category, or null when none or several are enabled. */
export function singleCategoryName(cats: number): string | null {
  const enabled = CATEGORIES.filter((category) => (cats & category.bit) === 0);
  return enabled.length === 1 ? (enabled[0]?.name ?? null) : null;
}

/** Listing filters, carried in the address and in the remembered filter set. */
export interface SearchFilters {
  cats: number;
  rating: number;
  expunged: boolean;
  torrent: boolean;
  pageFrom: string;
  pageTo: string;
  /** App-owned posted-date range; `YYYY-MM-DD` or empty for no bound. */
  since: string;
  until: string;
  disableLanguage: boolean;
  disableUploader: boolean;
  disableTags: boolean;
  /** Search-scope switches the site honors by parameter but no longer renders in its form. */
  searchName: boolean;
  searchTags: boolean;
  searchDescription: boolean;
  searchTorrentFilenames: boolean;
  searchLowPowerTags: boolean;
  searchDownvotedTags: boolean;
}

export interface SearchQuery extends SearchFilters {
  text: string;
}

/**
 * Filters owned by the advanced panel, with every one cleared.
 *
 * Category chips live outside the panel, so this is also the reset value that must keep `cats`.
 */
export function emptyAdvancedFilters(): Omit<SearchFilters, "cats"> {
  return {
    rating: 0,
    expunged: false,
    torrent: false,
    pageFrom: "",
    pageTo: "",
    since: "",
    until: "",
    disableLanguage: false,
    disableUploader: false,
    disableTags: false,
    searchName: false,
    searchTags: false,
    searchDescription: false,
    searchTorrentFilenames: false,
    searchLowPowerTags: false,
    searchDownvotedTags: false,
  };
}

/** The filter half of a query with every filter off, matching a bare gallery index page. */
export function emptySearchFilters(): SearchFilters {
  return { cats: 0, ...emptyAdvancedFilters() };
}

/** An empty query, matching a bare gallery index page. */
export function emptySearchQuery(): SearchQuery {
  return { text: "", ...emptySearchFilters() };
}

/**
 * The one inventory of filter fields: each `SearchFilters` key, the site parameter that carries it,
 * how its text parses, and whether it counts as an advanced filter. Parsing, writing,
 * `FILTER_PARAMS`, `hasAdvancedFilters` and the stored-filter validation all read this table, so
 * adding a filter is one row here plus its label in the panel — never three lists to re-sync.
 */
export type NumberFilterKey = "cats" | "rating";
export type StringFilterKey = "pageFrom" | "pageTo" | "since" | "until";
export type BooleanFilterKey =
  | "expunged"
  | "torrent"
  | "disableLanguage"
  | "disableUploader"
  | "disableTags"
  | "searchName"
  | "searchTags"
  | "searchDescription"
  | "searchTorrentFilenames"
  | "searchLowPowerTags"
  | "searchDownvotedTags";

export type FilterDescriptor =
  | { key: NumberFilterKey; param: string; kind: "number"; advanced: boolean }
  | { key: StringFilterKey; param: string; kind: "string"; advanced: boolean }
  | { key: BooleanFilterKey; param: string; kind: "boolean"; advanced: boolean };

export const FILTER_DESCRIPTORS: readonly FilterDescriptor[] = [
  { key: "cats", param: "f_cats", kind: "number", advanced: false },
  { key: "rating", param: "f_srdd", kind: "number", advanced: true },
  { key: "expunged", param: "f_sh", kind: "boolean", advanced: true },
  { key: "torrent", param: "f_sto", kind: "boolean", advanced: true },
  { key: "pageFrom", param: "f_spf", kind: "string", advanced: true },
  { key: "pageTo", param: "f_spt", kind: "string", advanced: true },
  { key: "since", param: "eh_since", kind: "string", advanced: true },
  { key: "until", param: "eh_until", kind: "string", advanced: true },
  { key: "disableLanguage", param: "f_sfl", kind: "boolean", advanced: true },
  { key: "disableUploader", param: "f_sfu", kind: "boolean", advanced: true },
  { key: "disableTags", param: "f_sft", kind: "boolean", advanced: true },
  { key: "searchName", param: "f_sname", kind: "boolean", advanced: true },
  { key: "searchTags", param: "f_stags", kind: "boolean", advanced: true },
  { key: "searchDescription", param: "f_sdesc", kind: "boolean", advanced: true },
  { key: "searchTorrentFilenames", param: "f_storr", kind: "boolean", advanced: true },
  { key: "searchLowPowerTags", param: "f_sdt1", kind: "boolean", advanced: true },
  { key: "searchDownvotedTags", param: "f_sdt2", kind: "boolean", advanced: true },
];

/** Write one filter field under its key; the descriptor switch narrows the value type. */
export function setFilterField<K extends keyof SearchFilters>(
  target: Partial<SearchFilters>,
  key: K,
  value: SearchFilters[K],
): void {
  target[key] = value;
}

/** Strict whole-string integer; anything else (absent, junk, trailing text) means no filter. */
function parseFilterInt(raw: string | null): number {
  if (raw === null) {
    return 0;
  }
  const trimmed = raw.trim();
  return /^-?\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : 0;
}

/** One posted-date bound, kept only when it is a real `YYYY-MM-DD` day. */
function dateBound(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return "";
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? "" : value;
}

export function parseSearchQuery(url: URL): SearchQuery {
  const params = url.searchParams;
  const query: SearchQuery = { text: params.get("f_search") ?? "", ...emptySearchFilters() };
  for (const descriptor of FILTER_DESCRIPTORS) {
    switch (descriptor.kind) {
      case "number":
        setFilterField(query, descriptor.key, parseFilterInt(params.get(descriptor.param)));
        break;
      case "string":
        setFilterField(query, descriptor.key, params.get(descriptor.param) ?? "");
        break;
      case "boolean":
        setFilterField(query, descriptor.key, params.has(descriptor.param));
        break;
    }
  }
  // The numeric filters are closed domains: category bits the table knows, and the site's
  // 0–5 rating floor. Anything outside is dropped here, not carried through the address.
  const knownCats = CATEGORIES.reduce((mask, category) => mask | category.bit, 0);
  query.cats &= knownCats;
  query.rating = Math.min(5, Math.max(0, query.rating));
  query.since = dateBound(query.since);
  query.until = dateBound(query.until);
  return query;
}

/** URL parameters that mean the address already chose its own filters. */
export const FILTER_PARAMS: readonly string[] = FILTER_DESCRIPTORS.map(
  (descriptor) => descriptor.param,
);

/** Whether one advanced descriptor's field is active in `query`. */
function isAdvancedActive(descriptor: FilterDescriptor, query: SearchFilters): boolean {
  switch (descriptor.kind) {
    case "number":
      return query[descriptor.key] > 0;
    case "string":
      return query[descriptor.key].trim() !== "";
    case "boolean":
      return query[descriptor.key];
  }
}

/** Whether any filter beyond the free-text query and category bits is active. */
export function hasAdvancedFilters(query: SearchFilters): boolean {
  return FILTER_DESCRIPTORS.some(
    (descriptor) => descriptor.advanced && isAdvancedActive(descriptor, query),
  );
}

/** Write the filter part of a query using the site's own parameter names. */
export function writeSearchFilters(params: URLSearchParams, query: SearchFilters): void {
  for (const descriptor of FILTER_DESCRIPTORS) {
    switch (descriptor.kind) {
      case "number": {
        const value = query[descriptor.key];
        // Category bits write whenever any are set; an advanced number (the rating floor) writes
        // only once it actually restricts results.
        if (descriptor.advanced ? value > 0 : value !== 0) {
          params.set(descriptor.param, String(value));
        }
        break;
      }
      case "string": {
        const value = query[descriptor.key].trim();
        if (value !== "") {
          params.set(descriptor.param, value);
        }
        break;
      }
      case "boolean":
        if (query[descriptor.key]) {
          params.set(descriptor.param, "on");
        }
        break;
    }
  }
  if (hasAdvancedFilters(query)) {
    params.set("advsearch", "1");
  }
}

/** Build a search URL from the same query shape the UI edits. */
export function buildSearchUrl(query: SearchQuery): string {
  const params = new URLSearchParams();
  const text = query.text.trim();

  if (text) {
    params.set("f_search", text);
  }
  writeSearchFilters(params, query);

  const search = params.toString();
  return search ? `/?${search}` : "/";
}

export function categoryFromClass(cls: string | null | undefined): Category | null {
  if (!cls) {
    return null;
  }
  return CATEGORIES.find((category) => category.cls === cls) ?? null;
}

/** Convert an EH tag URL into an exact-match `f_search` token. */
export function tagTokenFromHref(href: string, base: string | URL): string | null {
  const url = safeUrl(href, base);
  return url ? tagTokenFromUrl(url) : null;
}

/**
 * Convert an uploader URL (`/uploader/<name>`) into the `uploader:` search token, using the same
 * exact-match serializer as tag links.
 */
export function uploaderTokenFromHref(href: string, base: string | URL): string | null {
  const url = safeUrl(href, base);
  return url ? uploaderTokenFromUrl(url) : null;
}

function tagTokenFromUrl(url: URL): string | null {
  const match = /^\/tag\/([^:]+):(.+)$/.exec(url.pathname);
  if (!match) {
    return null;
  }

  const namespace = match[1] ?? "";
  let value: string;
  try {
    value = decodeURIComponent((match[2] ?? "").replace(/\+/g, " ")).trim();
  } catch {
    // `URL.pathname` keeps malformed escapes (`%ZZ`, a bare `%`); they are not a tag.
    return null;
  }
  if (!value) {
    return null;
  }

  return formatTagToken(namespace, value);
}

function uploaderTokenFromUrl(url: URL): string | null {
  const match = /^\/uploader\/([^/]+)\/?$/.exec(url.pathname);
  if (!match?.[1]) {
    return null;
  }

  let name: string;
  try {
    name = decodeURIComponent(match[1].replace(/\+/g, " ")).trim();
  } catch {
    return null;
  }
  if (!name) {
    return null;
  }

  return formatTagToken("uploader", name);
}
