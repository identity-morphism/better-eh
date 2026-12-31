/** Continue button and popover for the topbar: galleries with a live saved page, newest first. */

import type { LibraryEntry } from "../data/library";
import {
  clearLibrary,
  clearReadingProgressForKey,
  continueReading,
  libraryKey,
  readingState,
  readLater,
  setQueued,
} from "../data/library";
import { siteUrl } from "../site";
import { coverImg } from "./cover-image";
import { buttonEl, el, icon } from "./dom";
import { bindPopover } from "./popover";

function entryTitle(entry: LibraryEntry): string {
  return entry.title !== undefined && entry.title !== "" ? entry.title : `Gallery ${entry.gid}`;
}

interface LibraryRowSpec {
  readonly entry: LibraryEntry;
  /** Link target and wording; null renders a row with only the remove button. */
  readonly link: {
    readonly href: string;
    readonly title: string;
    readonly meta: string;
    readonly progress?: number | null;
  } | null;
  readonly removeLabel: string;
  readonly onRemove: () => void;
}

/** One popover row: cover, title and meta inside the link, plus the remove button. */
function libraryRow(spec: LibraryRowSpec, close: () => void, rerender: () => void): HTMLElement {
  const { entry } = spec;
  const title = entryTitle(entry);
  const row = el("div", { class: "continue-item" });
  if (spec.link !== null) {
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
      { class: "continue-link", href: spec.link.href, title: spec.link.title },
      cover,
    );
    const texts = el("span", { class: "continue-texts" });
    texts.append(
      el("span", { class: "continue-name", text: title }),
      el("span", { class: "continue-meta", text: spec.link.meta }),
    );
    if (spec.link.progress !== null && spec.link.progress !== undefined) {
      texts.append(
        el(
          "span",
          { class: "continue-progress", "aria-hidden": "true" },
          el("span", {
            class: "continue-progress-fill",
            style: `width: ${Math.round(spec.link.progress * 1000) / 10}%`,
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
    "aria-label": `Remove ${title} from ${spec.removeLabel}`,
    title: `Remove from ${spec.removeLabel}`,
  });
  remove.addEventListener("click", () => {
    spec.onRemove();
    rerender();
  });
  row.append(remove);
  return row;
}

function continueRow(entry: LibraryEntry, close: () => void, rerender: () => void): HTMLElement {
  const state = readingState(entry);
  const title = entryTitle(entry);
  return libraryRow(
    {
      entry,
      link:
        state.kind === "reading"
          ? {
              href: state.lastPage.url,
              title: `${title} — ${state.lastPage.counter}`,
              meta: `Resume p. ${state.lastPage.num} · ${state.lastPage.counter}`,
              progress: state.ratio,
            }
          : null,
      removeLabel: "continue reading",
      onRemove: () => {
        clearReadingProgressForKey(libraryKey(entry.gid, entry.token));
      },
    },
    close,
    rerender,
  );
}

/** One read-later row: cover, title, length, and a dequeue button. */
function queuedRow(entry: LibraryEntry, close: () => void, rerender: () => void): HTMLElement {
  const href = siteUrl(`/g/${entry.gid}/${entry.token}/`);
  return libraryRow(
    {
      entry,
      link: {
        href,
        title: entryTitle(entry),
        meta: entry.pageCount !== undefined ? `${entry.pageCount} pages` : "Not read yet",
      },
      removeLabel: "reading queue",
      onRemove: () => {
        setQueued(href, false);
      },
    },
    close,
    rerender,
  );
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
    const queued = readLater();
    if (entries.length === 0 && queued.length === 0) {
      container.append(
        el("p", {
          class: "continue-empty",
          text: "No saved reading positions yet. Pages you read will appear here.",
        }),
      );
    } else {
      if (entries.length > 0) {
        const list = el("div", { class: "continue-list" });
        for (const entry of entries) {
          list.append(continueRow(entry, close, () => renderInto(container, close, true)));
        }
        container.append(list);
      }
      if (queued.length > 0) {
        container.append(el("h3", { class: "continue-subhead", text: "Reading queue" }));
        const list = el("div", { class: "continue-list" });
        for (const entry of queued) {
          list.append(queuedRow(entry, close, () => renderInto(container, close, true)));
        }
        container.append(list);
      }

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
