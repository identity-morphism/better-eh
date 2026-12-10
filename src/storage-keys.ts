/**
 * Every userscript-storage key, defined once.
 *
 * Each module still owns its envelope version and payload shape (see `store.ts`); this table owns
 * only the strings, so a key cannot drift between its writer, its tests and the docs that list it.
 * Strings are byte-identical to the literals they replaced, except the two tag assets whose payload
 * format changed with the text codecs (`tag-index` v3, `tag-counts` v4): a renamed key starts that
 * cache cold instead of feeding old-format bytes to the new decoder.
 */
export const STORAGE_KEYS = {
  settings: "eh:settings:v2",
  library: "eh:library:v1",
  quickTags: "eh:saved-expressions:v1",
  searchHistory: "eh:search-history:v1",
  listFilters: "eh:list-filters:v1",
  listFiltersPanel: "eh:list-filters-open:v1",
  searchContext: "eh:search-context:v1",
  searchDraft: "eh:search-draft:v1",
  tagIndex: "eh:tag-index:v3",
  tagCounts: "eh:tag-counts:v4",
  tagUsage: "eh:tag-usage:v1",
  tagCompletions: "eh:tag-completions:v1",
} as const;

export type StorageKeyName = keyof typeof STORAGE_KEYS;
