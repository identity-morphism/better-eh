import { deleteFavorites, moveFavorites } from "../data/favorites";
import { rememberGalleries, snapshot as librarySnapshot } from "../data/library";
import type { FavoriteOrder, FavoritesPage } from "../parse/favorites";
import { orderParam } from "../parse/favorites";
import { formatPageRange } from "../parse/pager";
import { patchUrl } from "../parse/url";
import { SITE_PATHS } from "../site";
import type { ListItem } from "../types";
import { createCardGrid } from "../ui/card-grid";
import { buttonEl, countText, el, plural, whenAborted } from "../ui/dom";
import { revealInRow, trackScrollEdges } from "../ui/jump-row";
import { announceInto } from "../ui/live-region";
import { pageScaffold } from "../ui/page-scaffold";
import { pager } from "../ui/pager";
import { createPendingAction } from "../ui/pending-action";
import type { Popover } from "../ui/popover";
import { openPopover } from "../ui/popover";
import { resultCard } from "../ui/result-card";
import { nativePageAction, statePanel } from "../ui/state-panel";
import { displayTitlePrimary } from "../ui/title";
import { showToast } from "../ui/toast";
import type { ViewContext } from "./context";
import { createSelection } from "./favorites-selection";

interface BulkAction {
  run: () => Promise<void>;
  success: string;
}

/** Injectable mutations; the production defaults post to the site. */
interface FavoritesViewDeps {
  remove?: typeof deleteFavorites;
  move?: typeof moveFavorites;
}

/** The names the favorites page wears: grid heading and tab title. */
interface FavoritesLabels {
  /** Heading above the grid. */
  heading: string;
  /** Document-title parts without the site name; the active folder comes first when there is one. */
  title: readonly string[];
}

/**
 * Name the favorites page once.
 *
 * The heading always names the page ("Favorites"), while the tab title starts with the active
 * folder. The difference is intentional: the folder is where you are, the heading is what the page
 * is. The active tab takes its label from the same folder entry, so the two cannot disagree.
 */
export function favoritesLabels(data: FavoritesPage): FavoritesLabels {
  const active =
    data.active === "all"
      ? null
      : (data.folders.find((folder) => folder.slot === data.active) ?? null);
  return {
    heading: "Favorites",
    title: active === null ? ["Favorites"] : [active.name, "Favorites"],
  };
}

/** Favorites in the active folder, from the tab strip; null when the page does not carry them. */
function folderTotal(data: FavoritesPage): number | null {
  if (data.active === "all") {
    if (data.folders.length === 0) {
      return null;
    }
    return data.folders.reduce((total, folder) => total + folder.count, 0);
  }
  return data.folders.find((folder) => folder.slot === data.active)?.count ?? null;
}

/**
 * Number of the first card on this page, or null when cursor paging hides it.
 *
 * A `page` parameter names the position outright. The favorites pager mostly uses cursor links,
 * where only the first page and the last page say where they sit; a full page in between knows its
 * size but not its offset.
 */
function pageStart(data: FavoritesPage, total: number, count: number): number | null {
  const rawPage = new URL(data.url).searchParams.get("page");
  const page = rawPage === null ? Number.NaN : Number(rawPage);
  const lastPageStart = Math.max(1, total - count + 1);

  if (Number.isInteger(page) && page >= 0) {
    if (page === 0) {
      return 1;
    }
    return data.nextHref === null ? lastPageStart : page * count + 1;
  }
  if (data.prevHref === null) {
    return 1;
  }
  return data.nextHref === null ? lastPageStart : null;
}

/**
 * Header line: how much of the folder this page shows, so the page size is never mistaken for the
 * folder's size. Falls back to the page's own count when the folder total is unknown.
 */
function summaryText(data: FavoritesPage): string {
  if (data.search !== "") {
    return data.summary ?? countText(data.items.length, "match", "matches");
  }
  const count = data.items.length;
  const items = countText(count, "favorite", "favorites");
  const total = folderTotal(data);
  if (total === null || total < count || count === 0) {
    return data.summary ?? items;
  }

  const noun = plural(total, "favorite", "favorites");
  const start = pageStart(data, total, count);
  return start === null
    ? `Showing ${count.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${noun}`
    : formatPageRange({ start, end: start + count - 1, total, suffix: ` ${noun}` });
}

function folderHref(baseUrl: string, active: number | "all"): string {
  const url = new URL(SITE_PATHS.favorites, baseUrl);
  // Keep the search text and sort order; the folder and every page cursor drop, so switching
  // folders or searching starts at the first page instead of a stale offset.
  for (const [key, value] of new URL(baseUrl).searchParams) {
    if (key !== "favcat" && key !== "next" && key !== "prev" && key !== "page") {
      url.searchParams.set(key, value);
    }
  }
  if (active !== "all") {
    url.searchParams.set("favcat", String(active));
  }
  return url.href;
}

function orderHref(baseUrl: string, active: number | "all", order: FavoriteOrder): string {
  return patchUrl(folderHref(baseUrl, active), { set: { inline_set: orderParam(order) } });
}

function folderTab(label: string, count: number, href: string, active: boolean): HTMLAnchorElement {
  return el(
    "a",
    {
      class: active ? "favorites-tab is-active" : "favorites-tab",
      href,
      title: label,
      "aria-current": active ? "page" : null,
    },
    el("span", { class: "favorites-tab-name", text: label }),
    el("span", { class: "favorites-tab-count", text: count.toLocaleString("en-US") }),
  );
}

function orderLink(
  baseUrl: string,
  order: FavoriteOrder,
  label: string,
  active: number | "all",
  current: FavoriteOrder,
): HTMLAnchorElement {
  const selected = order === current;
  return el("a", {
    class: selected ? "favorites-order-link is-active" : "favorites-order-link",
    href: orderHref(baseUrl, active, order),
    "aria-current": selected ? "true" : null,
    text: label,
  });
}

/**
 * Render `/favorites.php`: folder tabs, the favorites grid with saved notes, bulk delete/move, and
 * pagination.
 *
 * `deps` swaps the mutation calls in tests; both default to the real same-origin POSTs. A
 * successful mutation re-runs the route so folder counts, the grid and the summary all reflect the
 * server's new state.
 */
export function renderFavorites(
  host: HTMLElement,
  data: FavoritesPage,
  ctx: ViewContext,
  deps?: FavoritesViewDeps,
): void {
  const labels = favoritesLabels(data);
  const remove = deps?.remove ?? deleteFavorites;
  const move = deps?.move ?? moveFavorites;

  const selection = createSelection(data.items.map((item) => item.gid));
  const pending = createPendingAction();
  let movePopover: Popover | null = null;
  // One bulk-action state instead of independent flags: armed and failed are mutually exclusive
  // by construction, and leaving `armed` always clears its timer and button paint.
  type BulkState =
    { kind: "idle" } | { kind: "armed"; count: number } | { kind: "failed"; action: BulkAction };
  let bulk: BulkState = { kind: "idle" };
  let armTimer: number | undefined;

  // Live so selection changes announce the count instead of only repainting it.
  const countLabel = el("span", { class: "favorites-bulk-count", "aria-live": "polite" });
  const statusText = el("span", { class: "favorites-bulk-status", role: "status" });
  statusText.hidden = true;

  const retryButton = buttonEl({ class: "btn btn-small favorites-retry", text: "Retry" });
  const removeButton = buttonEl({ class: "btn btn-small favorites-delete", text: "Delete" });
  const moveButton = buttonEl({
    class: "btn btn-small favorites-move",
    text: "Move to…",
    "aria-haspopup": "menu",
    "aria-expanded": "false",
  });

  const bar = el(
    "div",
    { class: "favorites-bulk", role: "region", "aria-label": "Selected favorites" },
    countLabel,
    statusText,
    retryButton,
    removeButton,
    moveButton,
  );
  bar.hidden = true;
  // The bar is fixed, so it cannot push the pager out of its own way. A measured tail spacer
  // guarantees enough scrollable room for the last controls to clear it while it is on screen.
  const bulkSpacer = el("div", { class: "favorites-bulk-spacer" });
  bulkSpacer.hidden = true;

  const syncBulkSpace = (): void => {
    const viewport = window.innerHeight;
    if (bar.hidden || !Number.isFinite(viewport) || viewport <= 0) {
      bulkSpacer.hidden = true;
      bulkSpacer.style.height = "";
      return;
    }
    bulkSpacer.hidden = false;
    const clearance = Math.ceil(viewport - bar.getBoundingClientRect().top);
    bulkSpacer.style.height = `${Math.max(0, clearance) + 8}px`;
  };

  const selectAll = el("input", { class: "favorites-check-all", type: "checkbox" });
  const grid = createCardGrid(ctx.signal);
  /** Each rendered card's checkbox, so a selection change writes only the boxes it changed. */
  const boxes = new Map<string, HTMLInputElement>();

  const setBulk = (next: BulkState): void => {
    const wasArmed = bulk.kind === "armed";
    bulk = next;
    if (wasArmed && next.kind !== "armed") {
      clearTimeout(armTimer);
      removeButton.classList.remove("is-armed");
      removeButton.textContent = "Delete";
    }
  };

  const disarmDelete = (): void => {
    setBulk({ kind: "idle" });
  };

  const syncBar = (): void => {
    const total = selection.size;
    const hidden = total === 0;
    const wasHidden = bar.hidden;
    if (bar.hidden !== hidden) {
      bar.hidden = hidden;
      // Only the bar appearing changes the scrollable room the pager needs; measuring on every
      // selection change would force a layout for nothing.
      syncBulkSpace();
    }
    const label = `${total} selected`;
    if (wasHidden && !bar.hidden) {
      // Appearing with its final text already in place would not announce; write it after the
      // unhide instead (the settings dirty-label pattern).
      announceInto(countLabel, label, (value) => {
        countLabel.textContent = value;
      });
    } else if (countLabel.textContent !== label) {
      countLabel.textContent = label;
    }
    statusText.hidden = bulk.kind !== "failed";
    retryButton.hidden = bulk.kind !== "failed";
    removeButton.disabled = total === 0 || pending.busy;
    moveButton.disabled = total === 0 || pending.busy;
    retryButton.disabled = pending.busy;
    // A confirmation names the count it will delete; a different selection needs a fresh one.
    if (bulk.kind === "armed" && total !== bulk.count) {
      disarmDelete();
    }
    selectAll.checked = selection.all;
    selectAll.indeterminate = selection.some && !selection.all;
    for (const [gid, box] of boxes) {
      const checked = selection.has(gid);
      if (box.checked !== checked) {
        box.checked = checked;
      }
    }
  };

  const perform = (action: BulkAction): void => {
    if (pending.busy || selection.size === 0) {
      return;
    }
    setBulk({ kind: "idle" });
    statusText.hidden = true;
    syncBar();

    void pending.run({
      run: action.run,
      signal: ctx.signal,
      setBusy: () => {
        syncBar();
      },
      success: () => {
        showToast(action.success);
        selection.clear();
        // The removed cards, folder counts and summary are stale until the page is re-read.
        ctx.reload();
      },
      failure: "Favorite update failed.",
      failed: (message) => {
        setBulk({ kind: "failed", action });
        statusText.textContent = message;
      },
      // The clicked action was disabled while the request ran; put focus on the recovery path.
      recover: () => retryButton,
    });
  };

  const openMoveMenu = (): void => {
    movePopover?.close();

    const content = el(
      "div",
      { class: "favorites-move-panel", role: "none" },
      el("div", { class: "favorites-move-head", role: "presentation", text: "Move to folder" }),
    );

    if (data.folders.length === 0) {
      content.append(
        el("div", { class: "favorites-move-empty", text: "No favorite folders found." }),
      );
    }

    for (const folder of data.folders) {
      const choice = buttonEl(
        { class: "favorites-move-item", role: "menuitem" },
        el("span", { class: "favorites-move-name", text: folder.name }),
        el("span", { class: "favorites-move-count", text: String(folder.count) }),
      );
      choice.addEventListener(
        "click",
        () => {
          movePopover?.close();
          const gids = selection.ids();
          perform({
            run: () => move(gids, folder.slot, ctx.signal),
            success: `Moved ${gids.length} ${plural(gids.length, "favorite", "favorites")} to ${folder.name}`,
          });
        },
        { signal: ctx.signal },
      );
      content.append(choice);
    }

    movePopover = openPopover({
      content,
      anchor: moveButton,
      role: "menu",
      label: "Move to folder",
      align: "end",
      autoFocus: true,
      signal: ctx.signal,
      onClose: () => {
        movePopover = null;
      },
    });
  };

  // Showing Favorites teaches the library these galleries, as a listing render does, so
  // read-later stamps queued here carry a title and cover.
  rememberGalleries(
    data.items.map((item) => ({
      href: item.href,
      meta: {
        title: displayTitlePrimary(item.title),
        cover: item.coverSrc,
        pageCount: item.pages ?? null,
      },
    })),
  );
  // One library read for the whole grid; each card looks its entry up in this snapshot.
  const library = librarySnapshot();

  const buildCard = (item: ListItem): HTMLElement => {
    const checkbox = el("input", {
      class: "favorites-checkbox",
      type: "checkbox",
      name: "modifygids[]",
      value: item.gid,
      "aria-label": `Select ${displayTitlePrimary(item.title)}`,
    });
    // `change` carries no modifiers; remember whether the click that causes it held shift.
    let shift = false;
    checkbox.addEventListener("click", (event) => {
      shift = event.shiftKey;
    });
    checkbox.addEventListener(
      "change",
      () => {
        selection.toggle(item.gid, { shift });
        shift = false;
      },
      { signal: ctx.signal },
    );

    const select = el("label", { class: "favorites-select", title: "Select favorite" }, checkbox);
    boxes.set(item.gid, checkbox);

    return resultCard(item, ctx.signal, {
      className: "favorites-card",
      cover: select,
      library,
      warm: ctx.warm,
      note: data.notes.get(item.gid),
    });
  };

  grid.append(data.items.map(buildCard));

  selectAll.addEventListener(
    "change",
    () => {
      selection.setAll(selectAll.checked);
    },
    { signal: ctx.signal },
  );

  removeButton.addEventListener(
    "click",
    () => {
      if (selection.size === 0) {
        return;
      }
      // Two steps: a bulk delete that removes a whole folder's page needs a deliberate confirm.
      if (bulk.kind !== "armed") {
        setBulk({ kind: "armed", count: selection.size });
        removeButton.classList.add("is-armed");
        removeButton.textContent = `Delete ${selection.size}?`;
        armTimer = window.setTimeout(disarmDelete, 4000);
        return;
      }
      disarmDelete();
      const gids = selection.ids();
      perform({
        run: () => remove(gids, ctx.signal),
        success: `Deleted ${gids.length} ${plural(gids.length, "favorite", "favorites")}`,
      });
    },
    { signal: ctx.signal },
  );
  moveButton.addEventListener("click", openMoveMenu, { signal: ctx.signal });
  retryButton.addEventListener(
    "click",
    () => {
      if (bulk.kind === "failed") {
        perform(bulk.action);
      }
    },
    { signal: ctx.signal },
  );

  const tabs = el("nav", { class: "favorites-tabs", "aria-label": "Favorite folders" });
  let allCount = 0;
  for (const folder of data.folders) {
    allCount += folder.count;
    const active = data.active === folder.slot;
    tabs.append(folderTab(folder.name, folder.count, folderHref(data.url, folder.slot), active));
  }
  tabs.prepend(folderTab("All", allCount, folderHref(data.url, "all"), data.active === "all"));

  const order = el(
    "div",
    { class: "favorites-order", role: "group", "aria-label": "Sort favorites" },
    el("span", { class: "favorites-order-label", text: "Order:" }),
    orderLink(data.url, "published", "Published Time", data.active, data.order),
    orderLink(data.url, "favorited", "Favorited Time", data.active, data.order),
  );

  const toolbar = el(
    "div",
    { class: "favorites-toolbar" },
    data.items.length > 0
      ? el(
          "label",
          { class: "check text-control" },
          selectAll,
          el("span", { text: "Select all on this page" }),
        )
      : null,
  );

  const searching = data.search !== "";
  const clearSearchHref = ((): string => {
    const url = new URL(folderHref(data.url, data.active));
    url.searchParams.delete("f_search");
    url.searchParams.delete("f_apply");
    return `${url.pathname}${url.search}`;
  })();
  const footer =
    data.items.length === 0
      ? statePanel({
          text: searching
            ? `No favorites match "${data.search}".`
            : data.active === "all"
              ? "You have no favorites yet."
              : "This folder has no favorites yet.",
          actions: searching
            ? [
                { label: "Clear search", href: clearSearchHref },
                { label: "Browse galleries", href: "/", primary: true },
                nativePageAction(),
              ]
            : [
                ...(data.active === "all"
                  ? []
                  : [{ label: "Show all favorites", href: folderHref(data.url, "all") }]),
                { label: "Browse galleries", href: "/", primary: true },
                nativePageAction(),
              ],
        })
      : pager({
          prev: data.prevHref,
          next: data.nextHref,
          label: "Favorite pages",
        });

  const search = el("form", { class: "favorites-search", role: "search" });
  const searchInput = el("input", {
    class: "field-input favorites-search-input",
    type: "search",
    name: "f_search",
    value: data.search,
    placeholder: "Search favorites",
    "aria-label": "Search favorites",
  });
  search.append(searchInput, buttonEl({ class: "btn btn-small", type: "submit", text: "Search" }));
  search.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      const url = new URL(folderHref(data.url, data.active));
      const text = searchInput.value.trim();
      if (text === "") {
        url.searchParams.delete("f_search");
        url.searchParams.delete("f_apply");
      } else {
        url.searchParams.set("f_search", text);
        url.searchParams.set("f_apply", "Search+Favorites");
      }
      ctx.navigate(`${url.pathname}${url.search}`);
    },
    { signal: ctx.signal },
  );

  pageScaffold(host, {
    title: labels.heading,
    summary: [el("span", { text: summaryText(data) })],
    signal: ctx.signal,
    navigate: ctx.navigate,
  });
  host.append(search, tabs, order, toolbar);
  if (data.items.length > 0) {
    host.append(grid.element);
    grid.refresh();
  }
  host.append(bar, footer, bulkSpacer);

  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(syncBulkSpace);
    observer.observe(bar);
    whenAborted(ctx.signal, () => observer.disconnect());
  }
  window.addEventListener("resize", syncBulkSpace, { passive: true, signal: ctx.signal });

  // On phones the tab strip scrolls; the folder being viewed must not start off-screen. The
  // scroll edges drive the fades, so the leading tab is not hard-clipped mid-word.
  const activeTab = tabs.querySelector<HTMLElement>(".favorites-tab.is-active");
  if (activeTab !== null) {
    revealInRow(tabs, activeTab, "instant");
  }
  trackScrollEdges(tabs, ctx.signal);

  const unsubscribe = selection.subscribe(syncBar);
  whenAborted(ctx.signal, unsubscribe);
  syncBar();
}
