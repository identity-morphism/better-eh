import type { CommentTransports, GalleryActionDeps } from "../data/gallery-actions";
import { voteTag } from "../data/gallery-actions";
import {
  clearReadingProgressForKey,
  galleryKey,
  getLibraryEntry,
  liveLastPage,
  rememberGallery,
  setQueued,
  subscribeLibrary,
} from "../data/library";
import type { MyTagChange } from "../data/my-tags";
import { applyMyTag, lookupUserTag, preloadUserTags, removeUserTag } from "../data/my-tags";
import { takeGalleryAnchor } from "../gallery-anchor";
import { warn } from "../log";
import { ParseMismatchError } from "../parse/errors";
import { parseGalleryPage } from "../parse/gallery";
import { formatPageRange } from "../parse/pager";
import { buildSearchUrl } from "../parse/query";
import { galleryGid, zeroBasedPageUrl } from "../parse/url";
import { getSearchDraft, setSearchDraftText, subscribeSearchDraft } from "../search-draft";
import { isLoggedIn } from "../session";
import { getSettings } from "../settings";
import { SITE_PATHS } from "../site";
import { toggleTagInSearch } from "../tags/model";
import type { DocumentOptions, HtmlResponse, PageLoader } from "../transport/loader";
import { loader } from "../transport/loader";
import type { GalleryApiConfig, GalleryData, GalleryThumb } from "../types";
import type { ActionMenuItem } from "../ui/action-menu";
import { bindContextMenu, openActionMenu } from "../ui/action-menu";
import { coverImg } from "../ui/cover-image";
import {
  appendChildren,
  buttonEl,
  countText,
  el,
  icon,
  openPopup,
  scrollAnchorOf,
  stickyReadingLine,
  whenAborted,
} from "../ui/dom";
import { favoriteButton } from "../ui/favmenu";
import { createFavoriteState } from "../ui/favorite-state";
import { commentsSection } from "../ui/gallery-comments";
import type { CommentSectionDeps } from "../ui/gallery-comments";
import { ratingControl } from "../ui/gallery-rating";
import { createTagRow } from "../ui/gallery-tag-row";
import type { TagRow, TagRowActions } from "../ui/gallery-tag-row";
import { createPagedRegion } from "../ui/infinite-scroll";
import type { PagedRegionHandle } from "../ui/infinite-scroll";
import type { PageSource } from "../ui/page-cursor";
import { installPageKeys } from "../ui/page-keys";
import { pager } from "../ui/pager";
import { paintReadLaterButton } from "../ui/result-card";
import { createScrollNav } from "../ui/scroll-nav";
import { starRow } from "../ui/stars";
import { nativeEmptyPanel, nativePageAction } from "../ui/state-panel";
import { thumbTile } from "../ui/thumb-tile";
import { displayTitlePrimary, titleNodes } from "../ui/title";
import { showToast } from "../ui/toast";
import { renderTopbar, searchFrom } from "../ui/topbar";
import { bindViewScale } from "../ui/view-scale";
import type { ViewContext } from "./context";
import { landGalleryAnchor } from "./gallery-anchor-landing";

/** Optional transports so tests can drive mutations and refreshes without the network. */
export interface GalleryViewDeps extends GalleryActionDeps, CommentTransports {
  /** Document loader for refetches; defaults to the shared loader. */
  document?: PageLoader["document"];
  /**
   * Re-fetch the gallery document after a mutation; defaults to `document` with navigation
   * priority.
   */
  loadDocument?: (url: string, options: DocumentOptions) => Promise<HtmlResponse>;
  /** Route-owned next-page source for appended thumbnail pages. */
  pageSource?: PageSource<GalleryThumb> | undefined;
}

/** Probe an image URL without inserting it, reporting the failure through `onError`. */
function probeImage(src: string, onError: () => void): void {
  const probe = el("img", { alt: "" });
  probe.addEventListener("error", onError, { once: true });
  probe.src = src;
}

function cover(data: GalleryData): HTMLElement {
  const node = el("div", { class: "gallery-cover" });
  if (!data.coverSrc) {
    node.classList.add("is-missing");
    node.textContent = "No cover";
    return node;
  }
  // The site's cover keeps whatever aspect `#gd1` declares: usually portrait, but a gallery whose
  // first page is landscape gets a landscape cover. Painting it as a CSS background with
  // `background-size: cover` in a fixed portrait box crops and upscales it, so pass the declared
  // size to the image and let it keep its own aspect.
  const image = coverImg({
    src: data.coverSrc,
    width: data.coverSize?.width,
    height: data.coverSize?.height,
    priority: true,
    onMissing: () => {
      node.classList.add("is-missing");
      node.textContent = "No cover";
    },
  });
  // A long-strip first page is capped and top-cropped like the card covers (list.css), instead
  // of stretching the gallery header indefinitely. The 2.5 cap mirrors `MAX_COVER_ASPECT`.
  const { width, height } = data.coverSize ?? {};
  if (width !== undefined && width > 0 && height !== undefined && height / width > 2.5) {
    node.classList.add("is-tall-cover");
  }
  node.append(image);
  return node;
}

/** Anonymous pages carry `apiuid = -1`; every mutation control stays hidden there. */
function writableConfig(data: GalleryData): GalleryApiConfig | null {
  const config = data.apiConfig;
  return config !== null && config.apiUid !== "-1" ? config : null;
}

/** Signed-in site pages for the gallery, plus the reader's own escape hatch. */
function siteActionItems(data: GalleryData): ActionMenuItem[] {
  const items: ActionMenuItem[] = [];
  const { archiverHref, torrentsHref, reportHref, expungeHref, renameHref } = data.actions;
  if (archiverHref !== null) {
    items.push({ label: "Archive Download", href: archiverHref });
  }
  if (torrentsHref !== null) {
    items.push({ label: "Torrent Download", href: torrentsHref });
  }
  if (reportHref !== null) {
    items.push({ label: "Report Gallery", href: reportHref, native: true });
  }
  if (expungeHref !== null) {
    items.push({ label: "Petition to Expunge", href: expungeHref, native: true });
  }
  if (renameHref !== null) {
    items.push({
      label: "Petition to Rename",
      href: renameHref,
      popup: { width: 675, height: 415 },
    });
  }
  items.push(nativePageAction());
  return items;
}

/** The site's own action column, rendered beside the details on wide screens. */
function siteActionRail(items: readonly ActionMenuItem[]): HTMLElement {
  const rail = el("nav", { class: "gallery-rail", "aria-label": "Site actions" });
  rail.append(el("span", { class: "rail-label", text: "Site actions" }));
  for (const item of items) {
    if (!("href" in item)) {
      continue;
    }
    // Same affordance as the More menu, without an external glyph: these are site pages, not
    // another host.
    const href = item.href;
    const popup = "popup" in item ? item.popup : undefined;
    rail.append(
      el(
        "a",
        {
          class: "rail-link",
          href,
          "data-native": "native" in item && item.native === true ? "" : null,
          onclick: popup
            ? (event: Event) => {
                event.preventDefault();
                openPopup(href, popup.width, popup.height);
              }
            : undefined,
        },
        el("span", { text: item.label }),
      ),
    );
  }
  return rail;
}

/**
 * The first cell already showing a page after `label`, which an appended page belongs ahead of.
 *
 * Placement follows the thumbnails' own labels instead of the caller's word: a page fetched out of
 * order lands in page order whether the sentinel walked to it or an anchor landing asked for it
 * directly, and a sequential append finds nothing later and lands at the end.
 */
export function cellAfter(grid: HTMLElement, label: number): HTMLElement | null {
  for (const child of grid.children) {
    if (!(child instanceof HTMLElement)) {
      continue;
    }
    const page = child.dataset.page;
    if (page !== undefined && Number(page) > label) {
      return child;
    }
  }
  return null;
}

function readAction(data: GalleryData): { href: string; label: string } | null {
  const url = new URL(data.url);
  const page = Number.parseInt(url.searchParams.get("p") ?? "0", 10) || 0;

  if (page === 0) {
    const firstHref = data.thumbs[0]?.href ?? null;
    return firstHref !== null ? { href: firstHref, label: "Read" } : null;
  }

  return { href: zeroBasedPageUrl(url.href, 0), label: "Start from page 1" };
}

/**
 * The reader address the read key opens: the saved reading position when there is one, else the
 * first thumbnail on screen. The key always opens the reader, unlike the primary control, which
 * offers "Start from page 1" on a later thumbnail page.
 */
function readTarget(data: GalleryData): string | null {
  return liveLastPage(getLibraryEntry(data.url))?.url ?? data.thumbs[0]?.href ?? null;
}

/**
 * The gallery's primary action.
 *
 * With a live library record the primary button itself becomes "Resume page N" (the counter rides
 * in its title), and a small clear control beside it forgets the record and turns the button back
 * into the plain Read action. Without a record it is the plain Read action.
 */
function primaryAction(
  data: GalleryData,
  read: { href: string; label: string } | null,
  ctx: ViewContext,
): HTMLElement {
  const fallback = (): HTMLElement =>
    read !== null
      ? el(
          "a",
          { class: "btn btn-primary", href: read.href },
          el("span", { text: read.label }),
          icon("arrowRight"),
        )
      : el("span", { class: "btn is-disabled", text: "No pages" });

  const entry = liveLastPage(getLibraryEntry(data.url));
  if (entry === null) {
    return fallback();
  }
  const link = el(
    "a",
    {
      class: "btn btn-primary gallery-resume",
      href: entry.url,
      title: `${entry.counter} · saved ${new Date(entry.at).toLocaleDateString()}`,
    },
    el("span", { text: `Resume page ${entry.num}` }),
    icon("arrowRight"),
  );
  const clear = buttonEl({
    class: "gallery-resume-clear",
    text: "Clear",
    "aria-label": "Clear saved reading position",
    title: "Clear saved reading position",
  });
  const group = el("span", { class: "gallery-resume-group" }, link, clear);
  let resumed = true;
  const revert = (): void => {
    if (!resumed) {
      return;
    }
    resumed = false;
    if (read === null) {
      group.replaceWith(el("span", { class: "btn is-disabled", text: "No pages" }));
      return;
    }
    // The button reverts to the plain Read action in the same spot, so focus is not lost.
    link.classList.remove("gallery-resume");
    link.removeAttribute("title");
    link.href = read.href;
    const label = link.querySelector("span");
    if (label !== null) {
      label.textContent = read.label;
    }
    clear.remove();
  };
  clear.addEventListener(
    "click",
    () => {
      const key = galleryKey(data.url);
      if (key !== null) {
        clearReadingProgressForKey(key);
      }
      showToast("Saved reading position cleared");
      revert();
    },
    { signal: ctx.signal },
  );
  // Clearing progress elsewhere (the Continue popover) reverts this button without a reload.
  const unsubscribe = subscribeLibrary(() => {
    if (liveLastPage(getLibraryEntry(data.url)) === null) {
      revert();
    }
  });
  whenAborted(ctx.signal, unsubscribe);
  return group;
}

/** Render a gallery detail page. */
export function renderGallery(
  host: HTMLElement,
  data: GalleryData,
  ctx: ViewContext,
  deps: GalleryViewDeps = {},
): void {
  let tagRow: TagRow | null = null;
  const topbar = renderTopbar({
    onSearch: searchFrom(ctx.navigate),
    chips: "draft",
    signal: ctx.signal,
  });

  // Tag clicks and chip edits only touch the draft; every chip's link and applied state follows.
  const unsubscribe = subscribeSearchDraft(() => {
    tagRow?.refresh();
  });
  whenAborted(ctx.signal, unsubscribe);

  // The header button and the favorite count both read this one state, so a change made from
  // either surface keeps them in step without re-reading the page.
  const favoriteState = createFavoriteState(data, data.favorite, isLoggedIn());
  const stopFavoriteInvalidation = favoriteState.subscribe(() => ctx.invalidate());
  whenAborted(ctx.signal, stopFavoriteInvalidation);
  const favorite = favoriteButton(favoriteState, ctx.signal);
  const config = writableConfig(data);
  const siteItems = siteActionItems(data);
  const openSiteMenu = (anchor: HTMLElement): void => {
    openActionMenu({ anchor, label: "Site actions", items: siteItems, signal: ctx.signal });
  };

  // Opening a gallery teaches the library its title, cover and length; recording a page stays
  // the viewer's job, so this never invents a resume position.
  rememberGallery(data.url, {
    title: displayTitlePrimary(data.title),
    cover: data.coverSrc,
    pageCount: data.pageCount,
  });
  const queueButton = buttonEl({ class: "gallery-queue", "aria-pressed": "false" });
  const paintQueue = (): void => {
    paintReadLaterButton(queueButton, getLibraryEntry(data.url)?.queuedAt !== undefined, true);
  };
  paintQueue();
  queueButton.addEventListener("click", () => {
    const queued = getLibraryEntry(data.url)?.queuedAt !== undefined;
    setQueued(data.url, !queued);
  });
  const stopQueuePaint = subscribeLibrary(paintQueue);
  whenAborted(ctx.signal, stopQueuePaint);
  const actions = el(
    "div",
    { class: "gallery-actions" },
    primaryAction(data, readAction(data), ctx),
    favorite,
    queueButton,
  );

  const meta = el("div", { class: "gallery-meta" });
  if (data.category) {
    meta.append(el("span", { class: `cat-badge ${data.category.cls}`, text: data.category.name }));
  }
  if (data.uploader) {
    meta.append(
      el("a", {
        class: "meta-link meta-dot",
        href: data.uploader.href,
        text: data.uploader.name,
      }),
    );
  }
  if (data.posted) {
    meta.append(el("span", { class: "meta-dot", text: data.posted }));
  }
  if (data.pageCount) {
    meta.append(el("span", { class: "meta-dot", text: countText(data.pageCount, "page") }));
  }
  if (data.size) {
    meta.append(el("span", { class: "meta-dot", text: data.size }));
  }
  // Signed-in pages carry the interactive rating control, which already shows the average; guests
  // get the same star row the result cards use.
  if (data.ratingInfo.average !== null && config === null) {
    const stars = starRow(data.ratingInfo.average);
    if (stars !== null) {
      stars.classList.add("meta-dot");
      meta.append(stars);
    }
    if (data.ratingInfo.votes) {
      meta.append(
        el("span", { class: "meta-dot", text: countText(data.ratingInfo.votes, "vote") }),
      );
    }
  }
  if (data.favCount !== null) {
    const baseCount = data.favCount;
    const favoritedAtLoad = favoriteState.get().favorited === true;
    const count = el("span", { class: "meta-dot", text: countText(baseCount, "favorite") });
    const unsubscribeCount = favoriteState.subscribe((snapshot) => {
      const favorited = snapshot.favorited === true;
      const total =
        favorited === favoritedAtLoad ? baseCount : Math.max(0, baseCount + (favorited ? 1 : -1));
      count.textContent = countText(total, "favorite");
    });
    whenAborted(ctx.signal, unsubscribeCount);
    meta.append(count);
  }
  if (data.parentHref) {
    const parentGid = galleryGid(data.parentHref);
    meta.append(
      el("a", {
        class: "meta-link meta-dot",
        href: data.parentHref,
        text: parentGid === null ? "Parent gallery" : `Parent: ${parentGid}`,
      }),
    );
  }
  // "Visible: Yes" is the default and says nothing; a hidden gallery does.
  if (data.visible !== null && data.visible !== "Yes") {
    meta.append(el("span", { class: "meta-dot", text: `Visible: ${data.visible}` }));
  }

  const rating =
    config === null
      ? null
      : ratingControl({
          config,
          rating: data.ratingInfo,
          post: deps.post,
          signal: ctx.signal,
          onRated: () => ctx.invalidate(),
        });

  // Right-clicking the title opens the same menu as the rail's native escape hatch. The title is
  // programmatically focusable so closing the menu can return focus to it.
  const title = el("h1", { class: "gallery-title", tabindex: "-1" }, titleNodes(data.title));
  if (data.alternateTitle !== null) {
    // The original title sits on its own line under the translated one.
    title
      .querySelector(".title-primary")
      ?.append(el("span", { class: "title-alt", text: data.alternateTitle }));
  }
  bindContextMenu(title, () => openSiteMenu(title), ctx.signal);

  const details = el("div", { class: "gallery-details" }, title, meta, actions);

  const header = el(
    "section",
    { class: "gallery-header" },
    cover(data),
    details,
    siteActionRail(siteItems),
  );

  const grid = el("div", { class: "thumb-grid" });
  for (const thumb of data.thumbs) {
    grid.append(thumbTile(thumb, false).cell);
  }

  const emptyThumbs =
    data.thumbs.length === 0
      ? nativeEmptyPanel("No page thumbnails found for this gallery.")
      : null;

  const documentLoader = deps.document ?? ((url, options) => loader.document(url, options));
  const load =
    deps.loadDocument ??
    ((url: string, documentOptions: DocumentOptions) =>
      documentLoader(url, { priority: "navigation", ...documentOptions }));

  // A refresh answer page is consumed for its comments alone, so its gate is smaller than the
  // route's: reject only when nothing gallery-shaped parsed (no title, thumbnails, or comments),
  // which is the layout-break signature. Comment-only answer pages pass.
  const assertGalleryRefresh = (refreshed: GalleryData): void => {
    if (
      refreshed.title.primary === "" &&
      refreshed.thumbs.length === 0 &&
      refreshed.comments.length === 0
    ) {
      throw new ParseMismatchError("the refreshed gallery page did not parse");
    }
  };

  const fetchGallery = async (): Promise<GalleryData | null> => {
    const response = await load(data.url, { fresh: true, signal: ctx.signal });
    if (ctx.signal.aborted) {
      return null;
    }
    const fresh = parseGalleryPage(response.doc, response.url);
    assertGalleryRefresh(fresh);
    return fresh;
  };

  /** The one fresh fetch+parse of the gallery page used by post-mutation refreshes. */
  let pendingReload: Promise<GalleryData | null> | null = null;
  const reload = (): Promise<GalleryData | null> => {
    if (pendingReload !== null) {
      return pendingReload;
    }
    const run = fetchGallery();
    pendingReload = run;
    const settle = (): void => {
      if (pendingReload === run) {
        pendingReload = null;
      }
    };
    run.then(settle, settle);
    return run;
  };

  const commentDeps: CommentSectionDeps = {
    post: deps.post,
    postComment: deps.postComment,
    editComment: deps.editComment,
    changed: () => ctx.invalidate(),
    refresh: async (page) => {
      if (page !== undefined) {
        const refreshed = parseGalleryPage(page.doc, page.url);
        assertGalleryRefresh(refreshed);
        replaceComments(refreshed);
        return;
      }
      const next = await reload();
      if (next !== null) {
        replaceComments(next);
      }
    },
  };

  let commentsNode: HTMLElement | null = null;

  const buildComments = (source: GalleryData): HTMLElement | null =>
    source.comments.length > 0 || config !== null
      ? commentsSection({
          data: source,
          config,
          deps: commentDeps,
          signal: ctx.signal,
        })
      : null;

  function replaceComments(next: GalleryData): void {
    const section = buildComments(next);
    if (section === null) {
      return;
    }
    if (commentsNode === null) {
      host.append(section);
    } else {
      commentsNode.replaceWith(section);
    }
    commentsNode = section;
    // This only runs after a successful post. The old composer (and the submit button that held
    // focus) is gone, so leave the caret in the fresh composer instead of dropping it on <body>.
    section.querySelector<HTMLTextAreaElement>(".comment-input")?.focus();
  }

  const runTagVote = async (tag: string, vote: 1 | -1): Promise<void> => {
    if (config === null) {
      return;
    }
    // The tag row renders no vote state, so the vote is the only network work.
    await voteTag(config, tag, vote, { post: deps.post });
  };

  const runTagVoteBatch = async (tags: string): Promise<void> => {
    if (config === null) {
      return;
    }
    await voteTag(config, tags, 1, { post: deps.post });
  };

  const runMyTag = async (tag: string, change: MyTagChange): Promise<void> => {
    if (config === null) {
      return;
    }
    const result = await applyMyTag(tag, change, {
      config,
      myTagsUrl: new URL(SITE_PATHS.myTags, data.url).href,
      existing: lookupUserTag(tag),
      loadDocument: load,
      post: deps.post,
      signal: ctx.signal,
    });
    showToast(result === "added" ? "Tag added to My Tags" : "My Tags updated");
    // The menu just changed the saved state; repaint the chip's mark without a remount.
    tagRow?.refresh();
  };

  const removeMyTag = async (tag: string): Promise<void> => {
    await removeUserTag(tag, {
      myTagsUrl: new URL(SITE_PATHS.myTags, data.url).href,
      loadDocument: load,
      signal: ctx.signal,
    });
    showToast("Tag removed from My Tags");
    tagRow?.refresh();
  };

  const tagActions: TagRowActions = {
    href: (token, sign) => {
      const current = getSearchDraft();
      return buildSearchUrl({
        ...current.query,
        text: toggleTagInSearch(current.text, token, sign, false),
      });
    },
    add: (token, sign) => {
      setSearchDraftText(toggleTagInSearch(getSearchDraft().text, token, sign));
    },
    // Rejections stay with the caller: the tag menu reports them inline.
    vote: (tag, vote) => runTagVote(tag, vote),
    addTags: (tags) => runTagVoteBatch(tags),
    watchTag: (tag, watched) => runMyTag(tag, { watched }),
    hideTag: (tag, hidden) => runMyTag(tag, { hidden }),
    colorTag: (tag, color) => runMyTag(tag, { color }),
    removeTag: removeMyTag,
    mark: (tag) => (getSettings().myTagMarks ? lookupUserTag(tag) : undefined),
    config,
    text: () => getSearchDraft().text,
  };

  tagRow = createTagRow(data, tagActions, ctx.signal);
  // Tags decide whether to read, so they sit in the header; rating comes last.
  appendChildren(details, [
    tagRow?.element ?? null,
    rating === null && !tagRow?.composer
      ? null
      : el("div", { class: "gallery-foot" }, rating, tagRow?.composer ?? null),
  ]);

  // Marks arrive after the page: read My Tags in the background once per session, then repaint the
  // chips the cache just answered for. The visible gallery never waits on this request.
  if (config !== null && data.tags.length > 0 && getSettings().myTagMarks) {
    void preloadUserTags({
      myTagsUrl: new URL(SITE_PATHS.myTags, data.url).href,
      loadDocument: load,
    }).then(
      () => {
        if (!ctx.signal.aborted) {
          tagRow?.refresh();
        }
      },
      (error: unknown) => {
        warn("My Tags preload failed", error);
      },
    );
  }

  commentsNode = buildComments(data);

  // Load sprite sheets only when tiles approach the viewport; probe each sheet once so a missing
  // sprite shows the tile's page number instead of an empty box. Tiles appended by infinite scroll
  // go through the same path.
  const missingSprites = new Set<string>();
  const probedSprites = new Set<string>();
  const spriteObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) {
          continue;
        }
        const tile = entry.target as HTMLElement;
        const sprite = tile.dataset.sprite;
        if (sprite) {
          tile.style.backgroundImage = `url("${sprite}")`;
          tile.classList.add("is-loaded");
        }
        spriteObserver.unobserve(tile);
      }
    },
    { rootMargin: "800px 0px" },
  );
  whenAborted(ctx.signal, () => spriteObserver.disconnect());

  const enhanceTiles = (cells: readonly HTMLElement[]): void => {
    for (const cell of cells) {
      const tile = cell.querySelector<HTMLElement>(".thumb");
      const sprite = tile?.dataset.sprite;
      if (!tile || !sprite) {
        continue;
      }
      if (missingSprites.has(sprite)) {
        tile.classList.add("is-missing");
        continue;
      }
      if (!probedSprites.has(sprite)) {
        probedSprites.add(sprite);
        probeImage(sprite, () => {
          missingSprites.add(sprite);
          for (const candidate of grid.querySelectorAll<HTMLElement>(".thumb")) {
            if (candidate.dataset.sprite === sprite) {
              candidate.classList.add("is-missing");
              spriteObserver.unobserve(candidate);
            }
          }
        });
      }
      spriteObserver.observe(tile);
    }
  };
  enhanceTiles([...grid.children] as HTMLElement[]);

  const navigation = el("div", { class: "gallery-paging" });
  // The site prints the page summary and pager immediately above the thumbnails.
  appendChildren(host, [topbar, header, emptyThumbs ?? navigation]);
  if (data.thumbs.length > 0) {
    host.append(grid);
  }
  appendChildren(host, [commentsNode]);

  // Appended pages grow the grid, so the site's "Showing A - B of C" line must grow with it. The
  // end follows the largest page label actually shown: contiguous appends grow it page by page,
  // and a target-first landing (a later block appended ahead of its backfill) reports that
  // block's end instead of a count that pretends the gap is filled.
  const pageRange = data.pageRange;
  // Highest label per appended page, keyed by the page's first label so that page's own undo drops
  // exactly its entry. Reading the map keeps the sync off the grid's cells as appends accumulate.
  const appendedEnds = new Map<number, number>();
  const shownEnd = (): number => {
    let end = pageRange?.end ?? 0;
    for (const last of appendedEnds.values()) {
      if (last > end) {
        end = last;
      }
    }
    return end;
  };
  const syncSummary = (): void => {
    const info = navigation.querySelector<HTMLElement>(".pager-info");
    if (info === null || pageRange === null || pageRange.total === 0) {
      return;
    }
    info.textContent = formatPageRange({
      ...pageRange,
      end: Math.min(pageRange.total, shownEnd()),
    });
  };

  // The region's handle, so an anchor landing can append pages itself; null only when there
  // are no thumbnails to page through.
  let region: PagedRegionHandle | null = null;

  if (emptyThumbs === null) {
    // First/Last and the page field navigate between thumbnail pages in either mode: in infinite
    // mode they leap past pages the sentinel would only append one scroll gesture at a time.
    const thumbPage = data.thumbPage;
    const thumbPageCount = data.thumbPageCount;
    const firstHref = thumbPage !== null && thumbPage > 1 ? zeroBasedPageUrl(data.url, 0) : null;
    const lastHref =
      thumbPage !== null && thumbPageCount !== null && thumbPage < thumbPageCount
        ? zeroBasedPageUrl(data.url, thumbPageCount - 1)
        : null;
    region = createPagedRegion<GalleryThumb>({
      signal: ctx.signal,
      registerAdvance: ctx.registerPageAdvance,
      next: data.nextHref,
      initial: data.thumbs,
      key: (thumb) => String(thumb.label),
      noun: "gallery pages",
      enabled: (settings) => settings.galleryInfiniteScroll,
      slot: navigation,
      onSync: syncSummary,
      pager: (withNext) => {
        const node = pager({
          first: firstHref,
          prev: data.prevHref,
          // Scrolling loads the thumbnail pages the site's Next link would open.
          next: withNext ? data.nextHref : null,
          last: lastHref,
          info:
            data.pageRange === null ? (data.pageSummary ?? "") : formatPageRange(data.pageRange),
          label: "Gallery pages",
          ...(thumbPage !== null && thumbPageCount !== null && thumbPageCount > 1
            ? {
                // Numbered links jump straight to a thumbnail page; the field covers the ones the
                // window leaves out, and both work in either mode.
                pages: {
                  current: thumbPage,
                  total: thumbPageCount,
                  href: (page: number) => zeroBasedPageUrl(data.url, page - 1),
                },
                goToPage: {
                  current: thumbPage,
                  go: (page: number) => {
                    const target = Math.min(Math.max(1, page), thumbPageCount);
                    ctx.navigate(zeroBasedPageUrl(data.url, target - 1));
                  },
                },
              }
            : {}),
        });
        node.classList.add("is-above");
        return node;
      },
      load: (url, signal) => {
        // The route table always supplies a feed for these kinds; an absent one ends the feed
        // with no append instead of failing the sentinel.
        if (deps.pageSource === undefined) {
          return Promise.resolve({ items: [], next: null });
        }
        return deps.pageSource(url, signal);
      },
      append: (thumbs) => {
        const cells = thumbs.map((thumb) => thumbTile(thumb, false).cell);
        const first = thumbs[0]?.label;
        // A page belongs ahead of the first cell that already shows a later page, which is what a
        // backfill after a target-first landing needs; otherwise it lands at the grid's end.
        const successor = first === undefined ? null : cellAfter(grid, first);
        if (successor !== null) {
          successor.before(...cells);
        } else {
          grid.append(...cells);
        }
        enhanceTiles(cells);
        if (first !== undefined) {
          let last = first;
          for (const thumb of thumbs) {
            if (thumb.label > last) {
              last = thumb.label;
            }
          }
          appendedEnds.set(first, last);
        }
        return () => {
          for (const cell of cells) {
            cell.remove();
          }
          if (first !== undefined) {
            appendedEnds.delete(first);
          }
        };
      },
      placeSentinel: (node) => {
        if (!node.hidden) {
          grid.after(node);
        }
      },
    });
  }

  if (emptyThumbs === null) {
    installPageKeys(ctx.signal, {
      step: null,
      next: () => {
        // Infinite mode extends the grid in place; paged mode follows the site's own next link.
        if (getSettings().galleryInfiniteScroll) {
          void region?.loadNext();
          return;
        }
        if (data.nextHref !== null) {
          ctx.navigate(data.nextHref);
        }
      },
      // Appends cannot be taken back, so Previous is always the previous thumbnail page.
      prev: () => {
        if (data.prevHref !== null) {
          ctx.navigate(data.prevHref);
        }
      },
      read: () => {
        const target = readTarget(data);
        if (target !== null) {
          ctx.navigate(target);
        }
      },
    });
    host.append(
      createScrollNav({
        signal: ctx.signal,
        enabled: (settings) => settings.galleryInfiniteScroll,
        label: "Gallery scroll",
      }),
    );
  }

  // Plain back-navigation restores by the first thumbnail at the reading line (the reader-exit
  // anchor above still owns its semantic landing when it fires).
  const unregisterAnchor = ctx.registerScrollAnchor(() =>
    scrollAnchorOf(grid, stickyReadingLine()),
  );
  whenAborted(ctx.signal, unregisterAnchor);

  // Leaving the reader anchors this mount on the thumbnail block holding the page that was
  // left (see gallery-anchor-landing.ts). Taking consumes the anchor for this mount whatever
  // the landing decides, so it can never fire twice; a mount whose parser could not infer a
  // thumb page size has no blocks to land on and simply drops it.
  const anchor = takeGalleryAnchor(data.url);
  if (anchor !== null && data.thumbPageSize !== null && data.thumbs.length > 0) {
    landGalleryAnchor({
      anchor,
      signal: ctx.signal,
      grid,
      url: data.url,
      pageSize: data.thumbPageSize,
      rangeStart: data.pageRange?.start ?? data.thumbs[0]?.label ?? 1,
      region,
      navigate: ctx.navigate,
      cancelScrollRestore: ctx.cancelScrollRestore,
    });
  }

  bindViewScale({
    signal: ctx.signal,
    apply: (settings) => {
      const itemWidth = data.thumbs[0]?.size?.width ?? 100;
      // Never upscale a sprite cell: the site serves gallery thumbnails at a fixed 200px width, so a
      // larger setting would only blur them.
      const size = Math.min(window.innerWidth <= 720 ? 110 : settings.galleryThumbSize, itemWidth);
      grid.style.setProperty("--thumb-size", `${size}px`);
      grid.style.setProperty("--gap", `${settings.gap}px`);
      grid.style.setProperty("--scale", String(size / itemWidth));
    },
  });
}
