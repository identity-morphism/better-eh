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
import { coverImg } from "./cover-image";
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
    let cover: HTMLImageElement | null = null;
    if (entry.cover !== undefined) {
      cover = coverImg({
        src: entry.cover,
        className: "continue-cover",
        onMissing: () => cover?.remove(),
      });
    }
    const link = el(
      "a",
      {
        class: "continue-link",
        href: lastPage.url,
        title: `${title} — ${lastPage.counter}`,
      },
      cover,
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
export function continueButton(signal: AbortSignal): HTMLButtonElement {
  const button = buttonEl({
    class: "icon-btn topbar-continue",
    "aria-label": "Continue reading",
    title: "Continue reading",
    "aria-haspopup": "dialog",
    "aria-expanded": "false",
  });
  button.append(icon("book"));

  function renderInto(container: HTMLElement, close: () => void, refocus = false): void {
    container.replaceChildren();
    const title = el("h2", {
      class: "continue-title",
      tabindex: "-1",
      text: "Continue reading",
    });
    container.append(title);

    const entries = continueReading();
    if (entries.length === 0) {
      container.append(
        el("p", {
          class: "continue-empty",
          text: "No saved reading positions yet. Pages you read will appear here.",
        }),
      );
    } else {
      const list = el("div", { class: "continue-list" });
      for (const entry of entries) {
        list.append(continueRow(entry, close, () => renderInto(container, close, true)));
      }
      container.append(list);

      const clear = buttonEl({ class: "continue-clear", text: "Clear all" });
      clear.addEventListener("click", () => {
        clearLibrary();
        renderInto(container, close, true);
      });
      container.append(clear);
    }

    // A rebuild removes the button that held focus; falling back to <body> would strand Tab
    // outside the panel and lose the close-focus return to the Continue button. Land on the
    // first remaining row control, or on the title when the list is empty.
    if (refocus) {
      const target =
        container.querySelector<HTMLElement>(".continue-link, .continue-remove") ?? title;
      target.focus();
    }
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
