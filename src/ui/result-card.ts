/**
 * One result card, assembled once.
 *
 * Listings and the favorites view describe the same gallery, so the article, its cover, title, meta
 * rows and the favorite mark wiring live here instead of being rebuilt (and drifting) in each
 * caller.
 */

import { favoriteColor } from "../data/favorites";
import {
  clearReadingProgressForKey,
  libraryKey,
  readingState,
  setQueued,
  snapshot as librarySnapshot,
  subscribeLibrary,
} from "../data/library";
import type { LibraryEntry, LibrarySnapshot } from "../data/library";
import type { FavoriteMark, ListItem } from "../types";
import { cardFactRows } from "./card-facts";
import { coverImg } from "./cover-image";
import { buttonEl, el, icon, whenAborted } from "./dom";
import { favoriteButton } from "./favmenu";
import { createFavoriteState } from "./favorite-state";
import type { FavoriteSnapshot } from "./favorite-state";
import { displayTitlePrimary, titleSegments } from "./title";

/**
 * Tallest card cover, as height divided by width.
 *
 * Normal portrait covers sit near 1.4. Long-strip galleries can declare a thumbnail tens of times
 * taller than wide; preserving that literally would make one masonry column thousands of pixels
 * taller than its neighbours. Extreme covers are capped and top-cropped instead.
 */
const MAX_COVER_ASPECT = 2.5;

/** How long intent (hover or focus) must rest on a card before its gallery warms. */
const CARD_WARM_DWELL_MS = 120;

/** Apply the site's favorite treatment (folder-coloured bar) to a posted-date node. */
function setFavoriteMark(node: HTMLElement, mark: FavoriteMark | null): void {
  node.classList.toggle("is-favorite", mark !== null);
  if (mark === null) {
    node.style.removeProperty("--fav-color");
    node.removeAttribute("title");
    return;
  }
  node.style.setProperty("--fav-color", favoriteColor(mark.slot));
  node.title = mark.kind === "folder" ? `In favorites: ${mark.folder}` : "In favorites";
}

/**
 * Cover link for a result card.
 *
 * The site serves each list thumbnail at the gallery's own aspect (portrait or landscape) and pins
 * width/height on the `<img>`; carrying those keeps the card honest instead of cropping and
 * upscaling the cover to a fixed portrait box.
 */
function cardCover(item: ListItem): HTMLElement {
  const link = el("a", {
    class: "card-cover",
    href: item.href,
    "aria-label": displayTitlePrimary(item.title),
    tabindex: "-1",
  });
  const missing = (): void => {
    // The visible placeholder is part of the link's text, so the name has to contain it. No
    // parentheses: name matching strips them, and "no cover" would stop counting.
    link.setAttribute("aria-label", `${displayTitlePrimary(item.title)} - no cover`);
    link.replaceChildren("No cover");
    link.classList.add("is-missing");
  };

  if (item.coverSrc) {
    const image = coverImg({
      src: item.coverSrc,
      width: item.coverSize?.width,
      height: item.coverSize?.height,
      onMissing: missing,
    });
    const width = item.coverSize?.width;
    const height = item.coverSize?.height;
    if (
      width !== undefined &&
      width > 0 &&
      height !== undefined &&
      height / width > MAX_COVER_ASPECT
    ) {
      link.classList.add("is-tall-cover");
    }
    link.append(image);
  } else {
    missing();
  }
  return link;
}

/**
 * Title line.
 *
 * The site prints the leading metadata ("[artist]"), the translated title and the original one as
 * one wrapped line. The card splits that into three stacked pieces: the artist line, the translated
 * title with the two-line clamp, and the original title truncated to one line.
 */
function cardTitle(item: ListItem): HTMLElement {
  const title = el("a", { class: "card-title", href: item.href });
  for (const segment of titleSegments(item.title)) {
    if (segment.kind === "leadingMeta") {
      title.append(el("span", { class: "card-artist", text: `${segment.meta.text} ` }));
    } else if (segment.kind === "primary") {
      title.append(el("span", { class: "card-primary", text: segment.text }));
    } else if (segment.kind === "secondary") {
      // The secondary title is its own stacked line (`.card-secondary`), never a pipe-separated run.
      title.append(el("span", { class: "card-secondary", text: segment.text }));
    }
  }
  return title;
}

/**
 * Category, rating, posted time, page count and the torrent link, in the order the site's own cards
 * use.
 *
 * The posted-date node comes back unmarked: the card's favorite state paints it, so the initial
 * paint and every later repaint write the same node exactly once.
 */
function cardMeta(item: ListItem): { element: HTMLElement; posted: HTMLElement | null } {
  let posted: HTMLElement | null = null;
  const meta = el(
    "div",
    { class: "card-meta" },
    ...cardFactRows(item, (text) => {
      posted = el("span", { class: "card-posted", text });
      return posted;
    }),
  );
  if (item.torrentsHref) {
    // The site's green arrow: rows with torrents link to the torrent page, the rest stay plain.
    meta.append(
      el(
        "a",
        {
          class: "card-torrent",
          href: item.torrentsHref,
          title: "Show torrents",
          "aria-label": "Show torrents",
        },
        icon("download"),
      ),
    );
  }
  return { element: meta, posted };
}

interface ResultCardOptions {
  /** Extra control laid over the cover, e.g. a selection checkbox. */
  cover?: HTMLElement;
  /** Show the favorite button and keep the posted-date mark in step (default true). */
  favorite?: boolean;
  /** Extra line under the meta row, e.g. a favorites note. */
  note?: string | undefined;
  /** Extra class on the article (base is `card`). */
  className?: string;
  /**
   * Library snapshot taken once by the list render, so a page of cards costs one storage read
   * instead of one per card.
   */
  library?: LibrarySnapshot;
  /** This gallery's library record, when the caller already resolved it. */
  resume?: LibraryEntry | null;
  /** Warm this gallery's document after intent rests on the card (the view's `ctx.warm`). */
  warm?: ((href: string) => void) | undefined;
  /** Mark the cover as newly seen (the Watched listing's new-since-last-visit items). */
  isNew?: boolean | undefined;
}

/** The live entry for this card: explicit record first, then the snapshot, then one read. */
function cardEntry(item: ListItem, options: ResultCardOptions): LibraryEntry | null {
  if (options.resume !== undefined) {
    return options.resume;
  }
  const key = libraryKey(item.gid, item.token);
  return options.library !== undefined
    ? (options.library.get(key) ?? null)
    : (librarySnapshot().get(key) ?? null);
}

/**
 * Progress bar and "Resume p. N" over the cover's lower edge, or null when this gallery has no live
 * saved page. The bar only renders when a page total is known; the link always carries the counter
 * as its title, so the position reads even without one. A finished gallery shows "Finished" instead
 * of a resume link. The × clears only the reading position, never the queue or metadata.
 */
function cardResume(item: ListItem, options: ResultCardOptions): HTMLElement | null {
  const state = readingState(cardEntry(item, options), item.pages);
  if (state.kind === "none") {
    return null;
  }
  const { lastPage, total } = state;
  const ratio = state.kind === "finished" ? 1 : state.ratio;
  const wrap = el("div", { class: "card-resume-wrap" });
  if (ratio !== null && total !== null) {
    const track = el(
      "span",
      {
        class: "card-progress",
        role: "progressbar",
        "aria-label": `Page ${lastPage.num} of ${total}`,
        "aria-valuemin": "1",
        "aria-valuemax": String(total),
        "aria-valuenow": String(Math.min(lastPage.num, total)),
      },
      el("span", {
        class: "card-progress-fill",
        style: `width: ${Math.round(ratio * 1000) / 10}%`,
      }),
    );
    wrap.append(track);
  }
  if (state.kind === "finished") {
    wrap.append(el("span", { class: "card-finished", text: "Finished" }));
  } else {
    wrap.append(
      el(
        "a",
        {
          class: "card-resume",
          href: lastPage.url,
          title: lastPage.counter,
          "aria-label":
            total === null
              ? `Resume page ${lastPage.num}`
              : `Resume page ${lastPage.num} of ${total}`,
        },
        el("span", { text: `Resume p. ${lastPage.num}` }),
      ),
    );
  }
  const clear = buttonEl({
    class: "card-clear",
    text: "×",
    title: "Clear reading progress",
    "aria-label": `Clear reading progress for ${displayTitlePrimary(item.title)}`,
  });
  clear.addEventListener("click", () => {
    clearReadingProgressForKey(libraryKey(item.gid, item.token));
  });
  wrap.append(clear);
  return wrap;
}

/**
 * Paint one reading-queue toggle: bookmark icon, pressed state and labels. `withLabel` adds the
 * visible text the gallery header button carries; cards are icon-only.
 */
export function paintReadLaterButton(
  button: HTMLElement,
  queued: boolean,
  withLabel: boolean,
): void {
  button.replaceChildren(
    icon("bookmark", queued),
    ...(withLabel ? [document.createTextNode(queued ? "Queued" : "Queue")] : []),
  );
  button.setAttribute("aria-pressed", String(queued));
  const action = queued ? "Remove from reading queue" : "Add to reading queue";
  // The accessible name starts with the visible word (WCAG 2.5.3).
  button.setAttribute("aria-label", `${queued ? "Queued" : "Queue"}: ${action.toLowerCase()}`);
  button.title = action;
}

/** The card's reading-queue toggle, seeded from the snapshot and repainted on library changes. */
function cardQueueButton(item: ListItem, options: ResultCardOptions): HTMLButtonElement {
  const button = buttonEl({ class: "card-queue" });
  paintReadLaterButton(button, cardEntry(item, options)?.queuedAt !== undefined, false);
  button.addEventListener("click", () => {
    const current = librarySnapshot().get(libraryKey(item.gid, item.token));
    setQueued(item.href, current?.queuedAt === undefined);
  });
  return button;
}

/** Warm the gallery after hover or focus rests on the cover; leaving cancels the pending warm. */
function bindCardWarm(
  cover: HTMLElement,
  href: string,
  warm: (href: string) => void,
  signal: AbortSignal,
): void {
  let warmTimer: ReturnType<typeof setTimeout> | null = null;
  const cancelWarm = (): void => {
    if (warmTimer !== null) {
      clearTimeout(warmTimer);
      warmTimer = null;
    }
  };
  const scheduleWarm = (): void => {
    if (warmTimer !== null) {
      return;
    }
    warmTimer = setTimeout(() => {
      warmTimer = null;
      warm(href);
    }, CARD_WARM_DWELL_MS);
  };
  cover.addEventListener("pointerenter", scheduleWarm, { signal });
  cover.addEventListener("pointerleave", cancelWarm, { signal });
  cover.addEventListener("focusin", scheduleWarm, { signal });
  cover.addEventListener(
    "focusout",
    (event) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !cover.contains(next)) {
        cancelWarm();
      }
    },
    { signal },
  );
  whenAborted(signal, cancelWarm);
}

/**
 * Build one result card.
 *
 * The card and its favorite button read one state, so the posted-date mark and every label cannot
 * disagree after a change. `signal` is the view lifetime; it aborts the favorite subscription.
 */
export function resultCard(
  item: ListItem,
  signal: AbortSignal,
  options: ResultCardOptions = {},
): HTMLElement {
  const favorite = createFavoriteState(item, item.favorite);
  const { element: meta, posted } = cardMeta(item);

  const article = el("article", {
    class: options.className === undefined ? "card" : `card ${options.className}`,
    "data-scroll-anchor": item.gid,
  });

  // One repaint paints every favorite surface: the posted-date bar, the card's folder-coloured
  // outline, and (inside the button) the star and its folder name.
  const repaint = (snapshot: FavoriteSnapshot): void => {
    const favorited = snapshot.favorited === true;
    article.classList.toggle("is-favorite", favorited);
    if (favorited) {
      article.style.setProperty("--fav-color", favoriteColor(snapshot.mark.slot));
    } else {
      article.style.removeProperty("--fav-color");
    }
    if (posted !== null) {
      setFavoriteMark(posted, snapshot.favorited === true ? snapshot.mark : null);
    }
  };
  repaint(favorite.get());
  const unsubscribe = favorite.subscribe(repaint);
  whenAborted(signal, unsubscribe);
  const cover = el("div", { class: "card-cover-wrap" }, cardCover(item));
  if (options.favorite !== false) {
    cover.append(favoriteButton(favorite, signal));
  }
  const queueButton = cardQueueButton(item, options);
  cover.append(queueButton);
  if (options.isNew === true) {
    cover.append(el("span", { class: "card-new", text: "New" }));
  }
  if (options.warm !== undefined) {
    bindCardWarm(cover, item.href, options.warm, signal);
  }
  let resumeNode = cardResume(item, options);
  if (resumeNode !== null) {
    cover.append(resumeNode);
  }
  if (options.cover) {
    cover.append(options.cover);
  }

  // Progress cleared elsewhere (the Continue popover) removes this card's overlay in place;
  // a fresh snapshot decides, so a record captured at render time cannot outlive its clearing.
  const repaintResume = (): void => {
    const fresh = librarySnapshot();
    paintReadLaterButton(
      queueButton,
      fresh.get(libraryKey(item.gid, item.token))?.queuedAt !== undefined,
      false,
    );
    const next = cardResume(item, { library: fresh });
    // The whole rebuilt subtree decides sameness: a library update that only learns the page
    // total changes the progress bar (and its aria-valuemax) while the resume link stays put.
    const same =
      (next === null && resumeNode === null) ||
      (next !== null && resumeNode !== null && next.outerHTML === resumeNode.outerHTML);
    if (same) {
      return;
    }
    if (resumeNode !== null) {
      if (next !== null) {
        resumeNode.replaceWith(next);
      } else {
        resumeNode.remove();
      }
    } else if (next !== null) {
      if (options.cover) {
        cover.insertBefore(next, options.cover);
      } else {
        cover.append(next);
      }
    }
    resumeNode = next;
  };
  const unsubscribeResume = subscribeLibrary(repaintResume);
  whenAborted(signal, unsubscribeResume);

  const body = el(
    "div",
    { class: "card-body" },
    cardTitle(item),
    item.uploader ? el("div", { class: "card-uploader", text: item.uploader }) : null,
    meta,
  );
  if (options.note) {
    body.append(el("p", { class: "favorites-note", title: options.note, text: options.note }));
  }
  article.append(cover, body);
  return article;
}
