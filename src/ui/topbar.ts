import { rememberQuery } from "../data/search-history";
import type { SearchDraft } from "../search-draft";
import { getSearchDraft, setSearchDraftText, subscribeSearchDraft } from "../search-draft";
import { isLoggedIn } from "../session";
import { getSettings } from "../settings";
import { toggleExpressionInSearch } from "../tags/model";
import { buttonEl, el, icon, searchInput, whenAborted } from "./dom";
import type { FrameHandle } from "./frame";
import { cancelFrame, requestFrame } from "./frame";
import { syncScrollEdges } from "./jump-row";
import type { ChipAction } from "./search-chips";
import { createSearchChips } from "./search-chips";
import { searchHistoryButton } from "./search-history";
import {
  backButton,
  brandLink,
  focusShortcut,
  IS_MAC,
  renderNav,
  revealActiveTab,
} from "./site-nav";
import { attachTagCombobox } from "./tag-combobox";
import type { TagCombobox } from "./tag-combobox";

export interface TopbarOptions {
  /** Submit the search. */
  onSearch: (text: string) => void;
  /** Keep chip edits in the draft instead of submitting them (gallery pages). */
  draftChips?: boolean;
  /** View lifetime; cleans up the combobox portal, global listeners and the draft subscription. */
  signal: AbortSignal;
}

/** Shared site header used by the list and gallery views. */
export function renderTopbar(options: TopbarOptions): HTMLElement {
  const initial = getSearchDraft();
  const form = el("form", { class: "topbar-search", role: "search" });
  const input = searchInput({
    name: "f_search",
    value: initial.text,
    placeholder: "Search tags or titles",
    "aria-label": "Search tags or titles",
    "aria-keyshortcuts": "Control+K Meta+K",
  });

  const clear = buttonEl(
    {
      class: "topbar-clear",
      "aria-label": "Clear search",
      title: "Clear search",
      hidden: "hidden",
    },
    icon("close"),
  );

  const hint = el("kbd", {
    class: "kbd topbar-kbd",
    "aria-hidden": "true",
    text: IS_MAC ? "⌘K" : "Ctrl K",
  });

  let combobox: TagCombobox | null = null;

  const history = searchHistoryButton({
    getQuery: () => input.value,
    onPick: (text) => {
      setSearchDraftText(text);
      submit(text);
    },
    onToggle: (text) => {
      setSearchDraftText(toggleExpressionInSearch(getSearchDraft().text, text));
    },
    signal: options.signal,
  });

  form.append(
    el("span", { class: "topbar-search-icon" }, icon("search")),
    input,
    clear,
    hint,
    history,
    buttonEl(
      { class: "topbar-search-submit", type: "submit", "aria-label": "Search" },
      el("span", { class: "topbar-search-submit-icon" }, icon("search")),
      el("span", { class: "topbar-search-submit-label", text: "Search" }),
    ),
  );

  const filters = el("div", { class: "topbar-filters", hidden: "hidden" });
  let renderedText = "";
  let filtersFrame: FrameHandle = null;
  let pendingText: string | null = null;

  /**
   * Gallery pages keep chip edits in the draft, so their chips are a view of the draft. Everywhere
   * else chips describe the committed query and hold still while the user types the next one.
   */
  const chipsFromDraft = options.draftChips === true;

  // The chips describe the committed query (or the draft on gallery pages), and the shortcut hint
  // only teaches while the field is idle and empty. Chips disappear while the field differs from
  // the text they describe, since their edits would rewrite the draft from stale state.
  function syncChromeVisibility(): void {
    // A queued draw already describes the field's text; hiding the row until the frame would flash
    // it out on every gallery keystroke. An empty queued query still clears the row at once.
    const described = pendingText ?? renderedText;
    const clearing = pendingText !== null && pendingText.trim() === "";
    filters.hidden = input.value !== described || filters.childElementCount === 0 || clearing;
    clear.hidden = input.value === "";
    hint.hidden = document.activeElement === input || input.value !== "";
  }

  function syncInputChrome(): void {
    syncChromeVisibility();
    // A row rendered while hidden had no width to measure; sync its fades when it becomes visible.
    const row = filters.firstElementChild;
    if (!filters.hidden && row instanceof HTMLElement) {
      syncScrollEdges(row);
    }
  }
  input.addEventListener("focus", syncInputChrome);
  input.addEventListener("blur", syncInputChrome);

  const submit = (text: string): void => {
    rememberQuery(text);
    options.onSearch(text);
  };

  // Chip edits flush the scheduled draw before focus moves: the button that was activated is gone,
  // and the focus target only exists after the row has reconciled.
  const applyChip = (text: string, action: ChipAction): void => {
    if (chipsFromDraft) {
      setSearchDraftText(text);
    } else {
      submit(text);
    }
    flushFilters();

    // Put focus on the chip that took the activated one's place, or the one before it when the
    // last chip was removed; only an empty row falls back to the field.
    if (action.type === "clear") {
      input.focus();
      return;
    }
    const nodes = [...filters.querySelectorAll<HTMLElement>(".term-toggle")];
    (nodes[action.index] ?? nodes[action.index - 1] ?? input).focus();
  };

  const chips = createSearchChips(applyChip, options.signal);

  function drawFilters(text: string): void {
    renderedText = text;
    if (chips.update(text)) {
      if (filters.firstElementChild !== chips.element) {
        filters.replaceChildren(chips.element);
      }
    } else if (filters.childElementCount !== 0) {
      filters.replaceChildren();
    }
    syncInputChrome();
  }

  function cancelFiltersDraw(): void {
    cancelFrame(filtersFrame);
    filtersFrame = null;
    pendingText = null;
  }

  function runFiltersDraw(): void {
    filtersFrame = null;
    const text = pendingText;
    pendingText = null;
    if (text !== null && text !== renderedText) {
      drawFilters(text);
    } else {
      syncInputChrome();
    }
  }

  /** Coalesce every draft notification in a frame into one chip reconciliation. */
  function scheduleFilters(text: string): void {
    pendingText = text;
    // Hide a now-stale row at once without measuring it; the chips catch up before the next paint.
    syncChromeVisibility();
    if (filtersFrame !== null) {
      return;
    }
    filtersFrame = requestFrame(runFiltersDraw);
  }

  function flushFilters(): void {
    if (pendingText === null) {
      return;
    }
    cancelFrame(filtersFrame);
    filtersFrame = null;
    runFiltersDraw();
  }

  function applyState(state: Readonly<SearchDraft>): void {
    if (input.value !== state.text) {
      input.value = state.text;
      combobox?.refresh();
    }
    const text = chipsFromDraft ? state.text : state.query.text;
    if (text !== renderedText) {
      // Draft chips follow every keystroke, so they wait for the frame; committed chips change on
      // submit (or another discrete action) and can update in place.
      if (chipsFromDraft) {
        scheduleFilters(text);
      } else {
        cancelFiltersDraw();
        drawFilters(text);
      }
    } else {
      cancelFiltersDraw();
      syncInputChrome();
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit(input.value);
  });

  input.addEventListener("input", () => {
    setSearchDraftText(input.value);
  });

  clear.addEventListener(
    "click",
    () => {
      setSearchDraftText("");
      // The portal keeps the old query's suggestions open otherwise: clearing the field does not
      // fire an `input` event, so the combobox never re-reads it.
      combobox?.refresh();
      input.focus();
    },
    { signal: options.signal },
  );

  combobox = getSettings().tagSuggestions
    ? attachTagCombobox({
        input,
        signal: options.signal,
        onCommit: () => setSearchDraftText(input.value),
      })
    : null;
  focusShortcut(input, options.signal);

  const back = backButton();
  const main = el("div", { class: "topbar-main" }, back, brandLink(), form);

  const nav = renderNav(location.pathname, isLoggedIn(), options.signal);
  revealActiveTab(nav, options.signal);
  const element = el("header", { class: "topbar" }, main, filters, nav);
  drawFilters(chipsFromDraft ? initial.text : initial.query.text);

  const unsubscribe = subscribeSearchDraft(applyState);
  const cleanup = (): void => {
    unsubscribe();
    cancelFiltersDraw();
    chips.destroy();
  };
  whenAborted(options.signal, cleanup);

  return element;
}
