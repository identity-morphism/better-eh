import { isRecord } from "../guards";
import type { SearchFilters, SearchQuery } from "../parse/query";
import {
  emptySearchFilters,
  FILTER_DESCRIPTORS,
  FILTER_PARAMS,
  hasAdvancedFilters,
  parseSearchQuery,
  setFilterField,
  writeSearchFilters,
} from "../parse/query";
import { categoryPathBit } from "../routes/identity";
import type { RouteOf } from "../routes/types";
import { STORAGE_KEYS } from "../storage-keys";
import { createStore, gmStorage } from "../store";

const VERSION = 1;

/**
 * Field-by-field validation of a stored filter record, like the library's entry normaliser. Unknown
 * fields are dropped and wrongly typed fields fall back to the empty filter. The descriptor table
 * in `parse/query.ts` is the field inventory, so a new filter validates itself here.
 */
function normalizeStoredFilters(value: unknown): Partial<SearchFilters> {
  if (!isRecord(value)) {
    return {};
  }
  const out: Partial<SearchFilters> = {};
  for (const descriptor of FILTER_DESCRIPTORS) {
    const fieldValue = value[descriptor.key];
    switch (descriptor.kind) {
      case "number":
        if (typeof fieldValue === "number" && Number.isFinite(fieldValue)) {
          setFilterField(out, descriptor.key, fieldValue);
        }
        break;
      case "string":
        if (typeof fieldValue === "string") {
          setFilterField(out, descriptor.key, fieldValue);
        }
        break;
      case "boolean":
        if (typeof fieldValue === "boolean") {
          setFilterField(out, descriptor.key, fieldValue);
        }
        break;
    }
  }
  return out;
}

const filters = createStore<Partial<SearchFilters>>(
  {
    key: STORAGE_KEYS.listFilters,
    version: VERSION,
    empty: () => ({}),
    decode: normalizeStoredFilters,
  },
  gmStorage(),
);

const panel = createStore<boolean>(
  {
    key: STORAGE_KEYS.listFiltersPanel,
    version: VERSION,
    empty: () => false,
    decode: (value) => (typeof value === "boolean" ? value : false),
  },
  gmStorage(),
);

/** The saved filters, or empty filters when nothing has been stored yet. */
function getListFilters(): SearchFilters {
  return { ...emptySearchFilters(), ...filters.read() };
}

/** Remember the filters the user just applied, so a bare listing shows them next session. */
export function saveListFilters(query: SearchQuery): void {
  // Spreading the query carries its free text too, which the filter writer ignores.
  filters.write({ ...emptySearchFilters(), ...query } satisfies SearchFilters);
}

/** Whether the filter panel is expanded; persisted so it reopens the same way. */
export function isListPanelOpen(): boolean {
  return panel.read();
}

export function setListPanelOpen(open: boolean): void {
  panel.write(open);
}

function hasFilters(prefs: SearchFilters): boolean {
  return prefs.cats !== 0 || hasAdvancedFilters(prefs);
}

/**
 * Add remembered filters to a listing address that did not choose any of its own.
 *
 * An explicit filter parameter or a category path (`/doujinshi`) always wins; a bare address (`/`,
 * a tag page, an uploader page, pagination links) inherits the remembered set. The route's URL and
 * query are rebuilt together, so callers never re-parse the patched address.
 */
export function applyPersistedListFilters(route: RouteOf<"list">): RouteOf<"list"> {
  if (route.scope !== "search" && route.scope !== "uploader") {
    return route;
  }
  const url = new URL(route.url);
  const pathBit = categoryPathBit(url.pathname);
  if (pathBit !== null && pathBit !== 0) {
    return route;
  }
  if (FILTER_PARAMS.some((name) => url.searchParams.has(name))) {
    return route;
  }
  const prefs = getListFilters();
  if (!hasFilters(prefs)) {
    return route;
  }
  writeSearchFilters(url.searchParams, prefs);
  return {
    ...route,
    url: url.href,
    // Keep the uploader's derived search token: the address does not carry it.
    query: { ...parseSearchQuery(url), text: route.query.text },
  };
}
