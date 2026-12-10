/** Continue button and popover for the topbar: galleries with a live saved page, newest first. */

import type { LibraryEntry } from "../data/library";
import {
  clearLibrary,
  clearResumeForKey,
  continueReading,
  libraryKey,
  liveLastPage,
  progressRatio,
} from "../data/library";
import { buttonEl, el, icon } from "./dom";
import { bindPopover } from "./popover";

function entryTitle(entry: LibraryEntry): string {
  return entry.title !== undefined && entry.title !== "" ? entry.title : `Gallery ${entry.gid}`;
}

function continueRow(entry: LibraryEntry, close: () => void, rerender: () => void): HTMLElement {
  const lastPage = liveLastPage(entry);
  const title = entryTitle(entry);
  const row = el("div", { class: "continue-item" });
  if (lastPage !== null) {
    const link = el(
      "a",
      {
        class: "continue-link",
        href: lastPage.url,
        title: `${title} — ${lastPage.counter}`,
      },
      entry.cover !== undefined
        ? el("img", {
            class: "continue-cover",
            src: entry.cover,
            alt: "",
            loading: "lazy",
            decoding: "async",
          })
        : null,
    );
    const texts = el("span", { class: "continue-texts" });
    texts.append(
      el("span", { class: "continue-name", text: title }),
      el("span", {
        class: "continue-meta",
        text: `Resume p. ${lastPage.num} · ${lastPage.counter}`,
      }),
    );
    const ratio = progressRatio(entry);
    if (ratio !== null) {
      texts.append(
        el(
          "span",
          { class: "continue-progress", "aria-hidden": "true" },
          el("span", {
            class: "continue-progress-fill",
            style: `width: ${Math.round(ratio * 1000) / 10}%`,
          }),
        ),
      );
    }
    link.append(texts);
    link.addEventListener("click", close);
    row.append(link);
  }
  const remove = buttonEl({
    class: "continue-remove",
    text: "×",
    "aria-label": `Remove ${title} from continue reading`,
    title: "Remove from continue reading",
  });
  remove.addEventListener("click", () => {
    clearResumeForKey(libraryKey(entry.gid, entry.token));
    rerender();
  });
  row.append(remove);
  return row;
}

/**
 * Button that opens the Continue popover.
 *
 * Every open rebuilds the panel from the library, so a gallery finished or cleared in another tab
 * (or in this one) is reflected without keeping a second in-memory copy. The library is local, so
 * the popover works signed out.
 */
export function continueButton(signal?: AbortSignal): HTMLButtonElement {
  const button = buttonEl({
    class: "icon-btn topbar-continue",
    "aria-label": "Continue reading",
    title: "Continue reading",
    "aria-haspopup": "dialog",
    "aria-expanded": "false",
  });
  button.append(icon("book"));

  function renderInto(container: HTMLElement, close: () => void): void {
    container.replaceChildren();
    container.append(el("h2", { class: "continue-title", text: "Continue reading" }));

    const entries = continueReading();
    if (entries.length === 0) {
      container.append(
        el("p", {
          class: "continue-empty",
          text: "No saved reading positions yet. Pages you read will appear here.",
        }),
      );
      return;
    }

    const list = el("div", { class: "continue-list" });
    for (const entry of entries) {
      list.append(continueRow(entry, close, () => renderInto(container, close)));
    }
    container.append(list);

    const clear = buttonEl({ class: "continue-clear", text: "Clear all" });
    clear.addEventListener("click", () => {
      clearLibrary();
      renderInto(container, close);
    });
    container.append(clear);
  }

  const popover = bindPopover(
    button,
    (close) => {
      const content = el("div", { class: "continue-reading" });
      renderInto(content, close);
      return { content };
    },
    {
      role: "dialog",
      label: "Continue reading",
      className: "continue-panel",
      autoFocus: true,
    },
    signal,
  );

  button.addEventListener("click", () => popover.toggle(), { signal });

  return button;
}
