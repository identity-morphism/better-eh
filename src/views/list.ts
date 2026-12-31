import {
  libraryKey,
  markWatchedSeen,
  rememberGalleries,
  snapshot as librarySnapshot,
  watchedSeenAt,
} from "../data/library";
import type { DateRange } from "../data/list-date";
import { isDateRangeActive, seekHref } from "../data/list-date";
import { isListPanelOpen, saveListFilters, setListPanelOpen } from "../data/list-filters";
import type { BooleanFilterKey, SearchQuery } from "../parse/query";
import {
  buildSearchUrl,
  CATEGORIES,
  emptyAdvancedFilters,
  emptySearchQuery,
  setFilterField,
  singleCategoryName,
  tagTokenFromHref,
} from "../parse/query";
import { ALL_CATEGORY_BITS } from "../routes/identity";
import type { ListScope } from "../routes/types";
import {
  getSearchDraft,
  isDocumentReload,
  setSearchDraftText,
  setSearchQuery,
  subscribeSearchDraft,
} from "../search-draft";
import { getSettings } from "../settings";
import { FRONT_PATH } from "../site";
import type { ListItem, ListPageData } from "../types";
import { createCardGrid } from "../ui/card-grid";
import {
  buttonEl,
  countText,
  el,
  icon,
  plural,
  scrollAnchorOf,
  stickyReadingLine,
  whenAborted,
} from "../ui/dom";
import { createSelect } from "../ui/form-controls";
import { createPagedRegion } from "../ui/infinite-scroll";
import type { PageSource } from "../ui/page-cursor";
import { installPageKeys } from "../ui/page-keys";
import { listHeader } from "../ui/page-scaffold";
import { pager } from "../ui/pager";
import { renderQuickTags } from "../ui/quick-tags";
import type { QuickTagsHandle } from "../ui/quick-tags";
import { resultCard } from "../ui/result-card";
import { createScrollNav } from "../ui/scroll-nav";
import { nativePageAction, statePanel } from "../ui/state-panel";
import { displayTitlePrimary } from "../ui/title";
import { renderTopbar } from "../ui/topbar";
import type { ViewContext } from "./context";

/** Optional route-owned page source so tests can drive appended pages without the network. */
interface ListViewDeps {
  pageSource?: PageSource<ListItem> | undefined;
}

/** The two names a listing wears: the heading above the grid and the tab title. */
interface ListLabels {
  /** Descriptive heading shown above the results. */
  heading: string;
  /** Document-title part; the route adapter prefixes the site name. */
  title: string;
}

/**
 * Name a listing once.
 *
 * The heading says what the result set is ("Currently popular"), while the tab title stays short
 * ("Popular") because browsers truncate it. The difference is intentional and lives here so the
 * grid and the tab cannot disagree; a `/tag/...` address carries its search text in the path, so
 * `pathTag` supplies the label when the query has none.
 */
export function listLabels(
  query: SearchQuery,
  scope: ListScope,
  pathTag: string | null,
): ListLabels {
  const text = query.text === "" ? (pathTag ?? "") : query.text;
  if (scope === "popular") {
    return { heading: "Currently popular", title: "Popular" };
  }
  if (scope === "watched") {
    return { heading: "Watched tag galleries", title: "Watched" };
  }
  if (scope === "uploader") {
    return { heading: "Uploader galleries", title: text === "" ? "Galleries" : text };
  }
  const category = singleCategoryName(query.cats);
  return {
    heading: text.trim()
      ? "Search results"
      : category === null
        ? "Gallery listings"
        : `${category} galleries`,
    title: text === "" ? (category ?? "Galleries") : text,
  };
}

function categoryChips(query: SearchQuery, ctx: ViewContext): HTMLElement {
  const row = el("div", { class: "cat-row", role: "group", "aria-label": "Categories" });

  const allEnabled = query.cats === 0;
  const all = buttonEl({
    class: "cat-chip",
    "aria-pressed": String(allEnabled),
    title: allEnabled ? "Disable every category" : "Enable every category",
    text: "All",
  });
  all.addEventListener(
    "click",
    () => {
      // Cycle: every category on while some are off, every category off while all are on.
      const next = { ...query, cats: allEnabled ? ALL_CATEGORY_BITS : 0 };
      saveListFilters(next);
      ctx.navigate(buildSearchUrl(next));
    },
    { signal: ctx.signal },
  );
  row.append(all);

  for (const category of CATEGORIES) {
    const enabled = (query.cats & category.bit) === 0;
    const chip = buttonEl({
      class: `cat-chip ${category.cls}`,
      "aria-pressed": String(enabled),
      title: enabled ? `Disable ${category.name}` : `Enable ${category.name}`,
      text: category.name,
    });
    chip.addEventListener(
      "click",
      () => {
        const next = { ...query, cats: query.cats ^ category.bit };
        saveListFilters(next);
        ctx.navigate(buildSearchUrl(next));
      },
      { signal: ctx.signal },
    );
    row.append(chip);
  }

  return row;
}

/** One advanced filter: when it is active, its summary wording, and whether it widens results. */
interface ListFilter {
  active: (query: SearchQuery) => boolean;
  label: (query: SearchQuery) => string;
  relaxed?: boolean | undefined;
}

/**
 * The boolean advanced filters: panel checkbox wording and collapsed-summary wording per key. The
 * key set is the descriptor table's boolean slice (`BooleanFilterKey`), so a boolean filter cannot
 * exist in the panel without existing in the query shape.
 */
interface BooleanFilterRow {
  key: BooleanFilterKey;
  checkbox: string;
  summary: string;
  relaxed?: boolean | undefined;
}

const BOOLEAN_FILTERS: readonly BooleanFilterRow[] = [
  { key: "expunged", checkbox: "Include expunged", summary: "Expunged included" },
  { key: "torrent", checkbox: "Require torrent", summary: "Torrent required" },
  {
    key: "disableLanguage",
    checkbox: "Disable language filter",
    summary: "Language filter off",
    relaxed: true,
  },
  {
    key: "disableUploader",
    checkbox: "Disable uploader filter",
    summary: "Uploader filter off",
    relaxed: true,
  },
  {
    key: "disableTags",
    checkbox: "Disable tag filter",
    summary: "Tag filter off",
    relaxed: true,
  },
  { key: "searchName", checkbox: "Search gallery name", summary: "Gallery name search" },
  { key: "searchTags", checkbox: "Search gallery tags", summary: "Gallery tag search" },
  {
    key: "searchDescription",
    checkbox: "Search gallery description",
    summary: "Description search",
  },
  {
    key: "searchTorrentFilenames",
    checkbox: "Search torrent filenames",
    summary: "Torrent filename search",
  },
  { key: "searchLowPowerTags", checkbox: "Search low-power tags", summary: "Low-power tag search" },
  {
    key: "searchDownvotedTags",
    checkbox: "Search downvoted tags",
    summary: "Downvoted tag search",
  },
];

/** The advanced filters, in the order the collapsed summary names them. */
const LIST_FILTERS: readonly ListFilter[] = [
  {
    active: (query) => query.rating > 0,
    label: (query) => `${query.rating}★ minimum`,
  },
  {
    active: (query) => query.pageFrom.trim() !== "" || query.pageTo.trim() !== "",
    label: (query) => {
      const from = query.pageFrom.trim();
      const to = query.pageTo.trim();
      return from !== "" && to !== ""
        ? `${from}–${to} pages`
        : from !== ""
          ? `${from}+ pages`
          : `≤${to} pages`;
    },
  },
  {
    active: (query) => isDateRangeActive({ since: query.since, until: query.until }),
    label: (query) => {
      const since = query.since.trim();
      const until = query.until.trim();
      return since !== "" && until !== ""
        ? `Posted ${since} – ${until}`
        : since !== ""
          ? `Posted from ${since}`
          : `Posted until ${until}`;
    },
  },
  ...BOOLEAN_FILTERS.map((filter) => ({
    active: (query: SearchQuery) => query[filter.key],
    label: () => filter.summary,
    relaxed: filter.relaxed,
  })),
];

/** The filters a query currently carries, with the labels the collapsed panel shows. */
function activeFilters(query: SearchQuery): Array<{ label: string; relaxed: boolean }> {
  return LIST_FILTERS.filter((filter) => filter.active(query)).map((filter) => ({
    label: filter.label(query),
    relaxed: filter.relaxed === true,
  }));
}

function advancedPanel(query: SearchQuery, ctx: ViewContext): HTMLElement {
  const active = activeFilters(query);
  const activeCount = active.length;
  const activeLabels = active.map((filter) => filter.label);

  const rating = createSelect({
    class: "field-select",
    ariaLabel: "Minimum rating",
    value: String(query.rating),
    options: [0, 2, 3, 4, 5].map((value) => ({
      value: String(value),
      label: value === 0 ? "Any rating" : `${value} stars`,
    })),
  });

  const pageFrom = el("input", {
    class: "field-input",
    type: "number",
    min: "0",
    step: "1",
    inputmode: "numeric",
    placeholder: "min",
    value: query.pageFrom,
    "aria-label": "Minimum pages",
  });
  const pageTo = el("input", {
    class: "field-input",
    type: "number",
    min: "0",
    step: "1",
    inputmode: "numeric",
    placeholder: "max",
    value: query.pageTo,
    "aria-label": "Maximum pages",
  });

  const sinceDate = el("input", {
    class: "field-input",
    type: "date",
    placeholder: "YYYY-MM-DD",
    title: "Show galleries posted on or after this day",
    value: query.since,
    "aria-label": "Posted since",
    style: "width: 10rem",
  });
  const untilDate = el("input", {
    class: "field-input",
    type: "date",
    placeholder: "YYYY-MM-DD",
    title: "Show galleries posted on or before this day",
    value: query.until,
    "aria-label": "Posted until",
    style: "width: 10rem",
  });

  const checkbox = (
    label: string,
    checked: boolean,
  ): { wrapper: HTMLElement; input: HTMLInputElement } => {
    const input = el("input", { type: "checkbox", checked: checked ? "checked" : null });
    return {
      wrapper: el("label", { class: "check" }, input, el("span", { text: label })),
      input,
    };
  };

  const boolInputs = new Map<BooleanFilterKey, HTMLInputElement>();
  const boolRows: HTMLElement[] = [];
  {
    const wrappers = BOOLEAN_FILTERS.map((filter) => {
      const control = checkbox(filter.checkbox, query[filter.key]);
      boolInputs.set(filter.key, control.input);
      return control.wrapper;
    });
    // The panel lays the checks out in rows of 2, then 3, 3 and 3; any further filters
    // continue in rows of 3 rather than falling off the panel.
    let offset = 0;
    for (const rowSize of [2, 3, 3, 3]) {
      boolRows.push(el("div", { class: "check-row" }, ...wrappers.slice(offset, offset + rowSize)));
      offset += rowSize;
    }
    while (offset < wrappers.length) {
      boolRows.push(el("div", { class: "check-row" }, ...wrappers.slice(offset, offset + 3)));
      offset += 3;
    }
  }

  const apply = (): void => {
    const next: SearchQuery = {
      ...query,
      rating: Number.parseInt(rating.read(), 10) || 0,
      pageFrom: pageFrom.value,
      pageTo: pageTo.value,
      since: sinceDate.value,
      until: untilDate.value,
    };
    for (const filter of BOOLEAN_FILTERS) {
      setFilterField(next, filter.key, boolInputs.get(filter.key)?.checked ?? false);
    }
    saveListFilters(next);
    ctx.navigate(buildSearchUrl(next));
  };

  const applyButton = buttonEl({
    class: "btn btn-primary btn-small",
    type: "submit",
    text: "Apply",
  });

  const reset = buttonEl({ class: "btn btn-ghost btn-small", text: "Reset" });
  reset.addEventListener(
    "click",
    () => {
      const next = { ...query, ...emptyAdvancedFilters() };
      saveListFilters(next);
      ctx.navigate(buildSearchUrl(next));
    },
    { signal: ctx.signal },
  );

  const form = el(
    "form",
    { class: "filters-grid" },
    el("label", { class: "field" }, el("span", { text: "Minimum rating" }), rating.element),
    el(
      "div",
      { class: "field" },
      el("span", { text: "Page count" }),
      el("div", { class: "field-row" }, pageFrom, el("span", { text: "to" }), pageTo),
    ),
    el("label", { class: "field" }, el("span", { text: "Posted since" }), sinceDate),
    el("label", { class: "field" }, el("span", { text: "Posted until" }), untilDate),
    ...boolRows,
    el(
      "div",
      { class: "filters-actions" },
      activeCount > 0 ? reset : null,
      applyButton,
      el("a", {
        class: "filters-native",
        href: `https://upld.${location.hostname}/image_lookup.php`,
        "data-native": "",
        target: "_blank",
        rel: "noopener",
        text: "File search",
        title: "Find galleries containing a file (native upload form)",
      }),
    ),
  );
  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      apply();
    },
    { signal: ctx.signal },
  );

  const details = el(
    "details",
    { class: "filters", open: isListPanelOpen() ? "" : null },
    el(
      "summary",
      { class: "filters-summary" },
      icon("filter"),
      el("span", { text: "Filters" }),
      activeCount > 0 ? el("span", { class: "filters-count", text: String(activeCount) }) : "",
      activeLabels.length > 0
        ? el("span", {
            class: "filters-active",
            text: activeLabels.join(" · "),
            title: activeLabels.join(" · "),
          })
        : "",
    ),
    form,
  );
  details.addEventListener(
    "toggle",
    () => {
      // The attribute, not the live property: test DOMs do not implement `details.open`.
      setListPanelOpen(details.hasAttribute("open"));
    },
    { signal: ctx.signal },
  );
  return details;
}

/** Mirror the field's draft into one line when it differs from the rendered results. */
function updateDraftNote(note: HTMLElement, applied: string, draft: string): void {
  const trimmed = draft.trim();
  if (trimmed === applied.trim()) {
    note.hidden = true;
    note.replaceChildren();
    return;
  }
  note.hidden = false;
  note.replaceChildren(
    "Showing results for ",
    el("strong", { text: applied.trim() || "everything" }),
    ". Press Enter to search ",
    el("strong", { text: trimmed || "everything" }),
    ".",
  );
}

/** Render a search/category results page. */
export function renderList(
  host: HTMLElement,
  data: ListPageData,
  query: SearchQuery,
  ctx: ViewContext,
  scope: ListScope = "search",
  deps: ListViewDeps = {},
): void {
  // A native `/tag/...` landing has no `f_search` text. Fold that tag into the query so the
  // field, the filter chips, and every rebuilt URL agree about what is being searched. The parsed
  // page's URL is the base: the view never re-reads the ambient browser address.
  const pathTag = tagTokenFromHref(new URL(data.url).pathname, data.url);
  const urlText = query.text === "" ? (pathTag ?? "") : query.text;
  const urlQuery = urlText === query.text ? query : { ...query, text: urlText };

  // A reloaded page has no query in its URL, but the tab may still hold an unsubmitted draft.
  // Prefill the field and chips from it without pretending the rendered results match.
  const draftText = urlText === "" && isDocumentReload() ? getSearchDraft().text : urlText;
  const draftQuery = draftText === urlQuery.text ? urlQuery : { ...urlQuery, text: draftText };
  setSearchQuery(draftQuery);

  const search = (next: string): void => {
    setSearchQuery({ ...urlQuery, text: next });
    ctx.navigate(buildSearchUrl({ ...urlQuery, text: next }));
  };

  let quickTags: QuickTagsHandle | null = null;
  const applied = urlQuery.text;
  const note = el("p", { class: "draft-note", hidden: "" });
  const topbar = renderTopbar({ onSearch: search, signal: ctx.signal });
  updateDraftNote(note, applied, draftText);

  const unsubscribe = subscribeSearchDraft((state) => {
    updateDraftNote(note, applied, state.text);
    quickTags?.refresh(state.text);
  });
  whenAborted(ctx.signal, unsubscribe);

  const active = activeFilters(urlQuery);
  const narrow = active.filter((filter) => !filter.relaxed).length;
  const relaxed = active.length - narrow;

  // The route row has already bounded the page and carried the range onto its next link; the view
  // only reports that a range is active.
  const range: DateRange = { since: urlQuery.since, until: urlQuery.until };
  const rangeActive = isDateRangeActive(range);
  const shownItems = data.items;
  const nextHref = data.nextHref;

  // The fallback count has to describe what the grid currently shows, including pages appended
  // by infinite scroll. A site-provided result line is a total, so it stays fixed. While a range
  // filters the page in-app, that total would be a lie: show the number of rendered cards instead.
  const countNode = el("span", {
    // Live so infinite-scroll appends announce the new total.
    "aria-live": "polite",
    text: rangeActive
      ? `${shownItems.length.toLocaleString("en-US")} shown`
      : (data.resultText ?? countText(data.items.length, "item")),
  });
  const header = listHeader({
    title: listLabels(urlQuery, scope, pathTag).heading,
    summary: [
      countNode,
      rangeActive
        ? el("span", {
            class: "badge date-filter-note",
            text: "Approximate while filtered.",
          })
        : null,
      narrow > 0 ? el("span", { class: "badge", text: countText(narrow, "filter") }) : null,
      relaxed > 0
        ? el("span", {
            class: "badge",
            text: `${relaxed.toLocaleString("en-US")} relaxed ${plural(relaxed, "filter")}`,
          })
        : null,
    ],
  });

  quickTags = renderQuickTags({
    getText: () => getSearchDraft().text,
    apply: setSearchDraftText,
    signal: ctx.signal,
  });

  const panel = el(
    "section",
    { class: "search-panel" },
    categoryChips(draftQuery, ctx),
    quickTags.element,
    advancedPanel(draftQuery, ctx),
  );

  const grid = createCardGrid(ctx.signal);
  // Showing a listing teaches the library these galleries (one write when anything is new),
  // and Watched compares first-seen stamps against the previous visit before this one lands.
  const rememberItems = (items: readonly ListItem[]): void => {
    rememberGalleries(
      items.map((item) => ({
        href: item.href,
        meta: {
          title: displayTitlePrimary(item.title),
          cover: item.coverSrc,
          pageCount: item.pages ?? null,
        },
      })),
    );
  };
  // New on Watched means first seen after the previous Watched visit; the stamp is read once,
  // before this render teaches the library anything, and appends compare against the same stamp.
  const watchedStamp = scope === "watched" ? watchedSeenAt() : 0;
  rememberItems(shownItems);
  // One library read for the whole page; each card looks its entry up in this snapshot.
  const library = librarySnapshot();
  const isNewItem = (snapshot: ReturnType<typeof librarySnapshot>, item: ListItem): boolean =>
    scope === "watched" &&
    (snapshot.get(libraryKey(item.gid, item.token))?.firstSeenAt ?? 0) > watchedStamp;
  grid.append(
    shownItems.map((item) =>
      resultCard(item, ctx.signal, { library, warm: ctx.warm, isNew: isNewItem(library, item) }),
    ),
  );
  if (scope === "watched") {
    markWatchedSeen();
  }

  const syncCount = (): void => {
    // A site-provided result line is a total, not the cards on screen, so appends never change it.
    if (!rangeActive && data.resultText !== null) {
      return;
    }
    const cards = grid.size();
    countNode.textContent = rangeActive
      ? `${cards.toLocaleString("en-US")} shown`
      : countText(cards, "item");
  };

  const footer = el("div");

  const clearFilters = (): void => {
    saveListFilters(emptySearchQuery());
    ctx.navigate(FRONT_PATH);
  };

  const canReset =
    urlQuery.text !== "" || urlQuery.cats !== 0 || narrow > 0 || relaxed > 0 || rangeActive;
  const empty =
    shownItems.length === 0
      ? statePanel({
          text: "No galleries were found on this page.",
          actions: [
            ...(canReset
              ? [
                  {
                    label: "Clear search and filters",
                    primary: true,
                    onClick: clearFilters,
                  },
                ]
              : []),
            nativePageAction(),
          ],
        })
      : null;

  host.append(topbar, note, header, panel);
  if (shownItems.length > 0) {
    // The cards are articles with no headings of their own; name their region for heading
    // navigation without adding visible chrome.
    host.append(el("h2", { class: "sr-only", text: "Results" }), grid.element);
    grid.refresh();
  }
  host.append(empty ?? footer);

  if (shownItems.length > 0) {
    // Back-navigation restores by the first card at the reading line, not a pixel count that
    // heights above it (viewport, card sizes) may have changed since the position was saved.
    const unregisterAnchor = ctx.registerScrollAnchor(() =>
      scrollAnchorOf(grid.element, stickyReadingLine()),
    );
    whenAborted(ctx.signal, unregisterAnchor);
  }

  const pageSource = deps.pageSource;

  if (empty === null) {
    const region = createPagedRegion<ListItem>({
      signal: ctx.signal,
      registerAdvance: ctx.registerPageAdvance,
      next: nextHref,
      initial: shownItems,
      key: (item) => item.gid,
      noun: "results",
      enabled: (settings) => settings.listInfiniteScroll,
      slot: footer,
      pager: (withNext) =>
        withNext
          ? pager({
              prev: data.prevHref,
              next: nextHref,
              label: "Result pages",
              seek: {
                go: (value) => ctx.navigate(seekHref(data.url, value)),
              },
            })
          : null,
      load: (url, signal) => {
        // The route table always supplies a feed for these kinds; an absent one ends the feed
        // with no append instead of failing the sentinel.
        if (pageSource === undefined) {
          return Promise.resolve({ items: [], next: null });
        }
        return pageSource(url, signal);
      },
      append: (incoming) => {
        rememberItems(incoming);
        // One fresh snapshot per appended page, never one per card.
        const appendedLibrary = librarySnapshot();
        const nodes = incoming.map((item) =>
          resultCard(item, ctx.signal, {
            library: appendedLibrary,
            warm: ctx.warm,
            isNew: isNewItem(appendedLibrary, item),
          }),
        );
        grid.append(nodes);
        return () => grid.remove(nodes);
      },
      placeSentinel: (node) => footer.append(node),
      onSync: syncCount,
    });
    installPageKeys(ctx.signal, {
      next: () => {
        // Infinite mode appends the next page of results; paged mode follows the site's next link.
        if (getSettings().listInfiniteScroll) {
          void region.loadNext();
          return;
        }
        if (nextHref !== null) {
          ctx.navigate(nextHref);
        }
      },
      prev: () => {
        if (data.prevHref !== null) {
          ctx.navigate(data.prevHref);
        }
      },
      // A feed has no gallery of its own to read.
      read: null,
      // Focus is the selection, so Enter opens the gallery the way any focused link does.
      step: (delta) => {
        const cards = grid.items();
        const at = cards.findIndex((card) => card.contains(document.activeElement));
        const from = at === -1 && delta === -1 ? cards.length : at;
        const card = cards[Math.min(cards.length - 1, Math.max(0, from + delta))];
        card?.querySelector<HTMLElement>("a.card-title")?.focus({ preventScroll: true });
        card?.scrollIntoView({ block: "nearest" });
      },
    });
    host.append(
      createScrollNav({
        signal: ctx.signal,
        enabled: (settings) => settings.listInfiniteScroll,
        label: "Results scroll",
      }),
    );
  }
}
