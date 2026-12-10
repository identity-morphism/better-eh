/**
 * One result card, assembled once.
 *
 * Listings and the favorites view describe the same gallery, so the article, its cover, title, meta
 * rows and the favorite mark wiring live here instead of being rebuilt (and drifting) in each
 * caller.
 */

import { folderColor } from "../data/favorites";
import {
  libraryKey,
  liveLastPage,
  progressRatio,
  snapshot as librarySnapshot,
  subscribeLibrary,
} from "../data/library";
import type { LibraryEntry, LibrarySnapshot } from "../data/library";
import type { FavoriteMark, ListItem } from "../types";
import { cardFactRows } from "./card-facts";
import { el, icon } from "./dom";
import { favoriteButton } from "./favmenu";
import { createFavoriteState } from "./favorite-state";
import type { FavoriteSnapshot } from "./favorite-state";

/**
 * Tallest card cover, as height divided by width.
 *
 * Normal portrait covers sit near 1.4. Long-strip galleries can declare a thumbnail tens of times
 * taller than wide; preserving that literally made one masonry column thousands of pixels taller
 * than its neighbours. Extreme covers are capped and top-cropped instead.
 */
const MAX_COVER_ASPECT = 2.5;

/** Apply the site's favorite treatment (folder-coloured bar) to a posted-date node. */
function setFavoriteMark(node: HTMLElement, mark: FavoriteMark | null): void {
  node.classList.toggle("is-favorite", mark !== null);
  if (mark === null) {
    node.style.removeProperty("--fav-color");
    node.removeAttribute("title");
    return;
  }
  node.style.setProperty(
    "--fav-color",
    mark.slot === null ? "var(--color-accent)" : folderColor(mark.slot),
  );
  node.title = mark.folder === "" ? "In favorites" : `In favorites: ${mark.folder}`;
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
    "aria-label": item.title.primary,
    tabindex: "-1",
  });
  const missing = (): void => {
    // The visible placeholder is part of the link's text, so the name has to contain it. No
    // parentheses: name matching strips them, and "no cover" would stop counting.
    link.setAttribute("aria-label", `${item.title.primary} - no cover`);
    link.replaceChildren("No cover");
    link.classList.add("is-missing");
  };

  if (item.coverSrc) {
    const image = el("img", {
      src: item.coverSrc,
      alt: "",
      loading: "lazy",
      decoding: "async",
      width: item.coverSize?.width ?? null,
      height: item.coverSize?.height ?? null,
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
    image.addEventListener("error", missing, { once: true });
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
  for (const meta of item.title.leading) {
    title.append(el("span", { class: "card-artist", text: `${meta.text} ` }));
  }
  title.append(el("span", { class: "card-primary", text: item.title.primary }));
  if (item.title.secondary) {
    // The secondary title is its own stacked line (`.card-secondary`), never a pipe-separated run.
    title.append(el("span", { class: "card-secondary", text: item.title.secondary }));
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
  note?: string;
  /** Extra class on the article (base is `card`). */
  className?: string;
  /**
   * Library snapshot taken once by the list render, so a page of cards costs one storage read
   * instead of one per card.
   */
  library?: LibrarySnapshot;
  /** This gallery's library record, when the caller already resolved it. */
  resume?: LibraryEntry | null;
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
 * as its title, so the position reads even without one.
 */
function cardResume(item: ListItem, options: ResultCardOptions): HTMLElement | null {
  const entry = cardEntry(item, options);
  const lastPage = liveLastPage(entry);
  if (entry === null || lastPage === null) {
    return null;
  }
  const total = entry.pageCount ?? item.pages ?? null;
  const ratio = progressRatio(entry, item.pages);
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
  return wrap;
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
  });

  // One repaint paints every favorite surface: the posted-date bar, the card's folder-coloured
  // outline, and (inside the button) the star and its folder name.
  const repaint = (snapshot: FavoriteSnapshot): void => {
    const favorited = snapshot.favorited === true;
    article.classList.toggle("is-favorite", favorited);
    if (favorited) {
      article.style.setProperty(
        "--fav-color",
        snapshot.slot === null ? "var(--color-star)" : folderColor(snapshot.slot),
      );
    } else {
      article.style.removeProperty("--fav-color");
    }
    if (posted !== null) {
      setFavoriteMark(
        posted,
        favorited ? { folder: snapshot.folder ?? "", slot: snapshot.slot } : null,
      );
    }
  };
  repaint(favorite.get());
  const unsubscribe = favorite.subscribe(repaint);
  signal.addEventListener("abort", unsubscribe, { once: true });
  const cover = el("div", { class: "card-cover-wrap" }, cardCover(item));
  if (options.favorite !== false) {
    cover.append(favoriteButton(favorite, signal));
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
    const next = cardResume(item, { library: librarySnapshot() });
    const same =
      (next === null && resumeNode === null) ||
      (next !== null &&
        resumeNode !== null &&
        next.querySelector(".card-resume")?.getAttribute("href") ===
          resumeNode.querySelector(".card-resume")?.getAttribute("href") &&
        next.querySelector(".card-resume")?.textContent ===
          resumeNode.querySelector(".card-resume")?.textContent);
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
  signal.addEventListener("abort", unsubscribeResume, { once: true });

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
