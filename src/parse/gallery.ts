import { galleryPopupUrl, siteEndpointUrl } from "../site";
import { tagNamespaceRef } from "../tags/model";
import type {
  FavoriteMark,
  GalleryActions,
  GalleryApiConfig,
  GalleryData,
  GalleryRating,
  GalleryThumb,
  PageRange,
  TagGroup,
  TagRef,
} from "../types";
import { toFavoriteSlot } from "../types";
import { parseComments } from "./gallery-comments";
import {
  anchorHref,
  categoryFromNode,
  parseApiCredentials,
  parseNumber,
  scriptValues as scanScriptValues,
  sizeFromStyle,
  textOf,
} from "./helpers";
import { parsePageRange } from "./pager";
import { parseTitle } from "./title";
import { galleryIdentity, zeroBasedPageUrl } from "./url";

const BACKGROUND_URL = /url\(["']?(.*?)["']?\)/;

function backgroundUrl(node: Element | null): string | null {
  if (!node || !("style" in node)) {
    return null;
  }
  // Read the CSSOM value first; a DOM without a CSS parser (the live canary uses linkedom) still
  // has the shorthand in the attribute.
  const declared =
    (node as HTMLElement).style.backgroundImage || (node.getAttribute("style") ?? "");
  const match = BACKGROUND_URL.exec(declared);
  return match?.[1] ?? null;
}

const SCRIPT_VALUE_NAMES = [
  "api_url",
  "apiuid",
  "apikey",
  "gid",
  "token",
  "base_url",
  "display_rating",
] as const;

/**
 * Every inline assignment the gallery parser reads, in one alternation.
 *
 * Scoping the names into a single pattern keeps document order: the first match for a name wins.
 */
/** Scan the document's inline scripts once and cache every known assignment. */
function scriptValues(doc: Document): ReadonlyMap<string, string | null> {
  return scanScriptValues(doc, SCRIPT_VALUE_NAMES);
}

/** Read a string or numeric literal assigned in an inline script. */
function scriptValue(doc: Document, name: string): string | null {
  return scriptValues(doc).get(name) ?? null;
}

/**
 * Parse the gallery API credentials: the shared pieces plus the gid/token every gallery mutation
 * must also carry.
 *
 * The script credentials only count for the gallery they name: when they disagree with the identity
 * derived from `pageUrl` (or the page URL names no gallery), there is no usable config, so a stale
 * or transplanted script block cannot aim mutations at another gallery.
 */
export function parseGalleryApiConfig(doc: Document, pageUrl: string): GalleryApiConfig | null {
  const credentials = parseApiCredentials(doc);
  const gid = scriptValue(doc, "gid");
  const token = scriptValue(doc, "token");
  const identity = galleryIdentity(pageUrl);
  if (!credentials || identity?.gid !== gid || identity.token !== token) {
    return null;
  }
  return { ...credentials, gid, token };
}

function parseTags(doc: Document, url: string): TagGroup[] {
  const groups: TagGroup[] = [];
  for (const row of doc.querySelectorAll("#taglist tr")) {
    const ns = textOf(row.querySelector("td.tc")).replace(/:$/, "");
    const anchors = [...row.querySelectorAll<HTMLAnchorElement>("td a[href*='/tag/']")];
    if (!ns || anchors.length === 0) {
      continue;
    }
    groups.push({
      ns: tagNamespaceRef(ns),
      tags: anchors.map((anchor): TagRef => {
        // The site appends an editorial note after a pipe: `japanese | definition revised …`.
        const [name = "", ...note] = textOf(anchor).split(" | ");
        const trimmed = note.join(" | ").trim();
        return {
          name: name.trim(),
          href: anchorHref(anchor, url),
          note: trimmed === "" ? null : trimmed,
        };
      }),
    });
  }
  return groups;
}

const PAGE_LABEL = /Page\s+(\d+)/i;

function parseThumbs(doc: Document, url: string): GalleryThumb[] {
  const grid = doc.getElementById("gdt");
  if (!grid) {
    return [];
  }

  const thumbs: GalleryThumb[] = [];
  const spriteCounts = new Map<string, number>();
  const children = grid.children;

  for (let index = 0; index < children.length; index++) {
    const node = children[index];
    if (node?.localName !== "a") {
      continue;
    }
    const tile = node.querySelector<HTMLElement>("div[style]");
    if (!tile) {
      continue;
    }

    const sprite = backgroundUrl(tile);
    if (!sprite) {
      continue;
    }

    const parsedWidth = parseNumber(tile.style.width);
    const parsedHeight = parseNumber(tile.style.height);
    const size =
      parsedWidth !== null && parsedWidth > 0 && parsedHeight !== null && parsedHeight > 0
        ? { width: parsedWidth, height: parsedHeight }
        : null;
    const x =
      Number.parseFloat(tile.style.backgroundPositionX || tile.style.backgroundPosition) || 0;
    const labelMatch = PAGE_LABEL.exec(tile.title);
    const label = labelMatch?.[1] ? Number.parseInt(labelMatch[1], 10) : index + 1;

    thumbs.push({
      href: anchorHref(node, url),
      label,
      sprite,
      x,
      size,
      spriteCount: 1,
    });
    spriteCounts.set(sprite, (spriteCounts.get(sprite) ?? 0) + 1);
  }

  for (const thumb of thumbs) {
    thumb.spriteCount = spriteCounts.get(thumb.sprite) ?? 1;
  }

  return thumbs;
}

function popupTarget(doc: Document, fragment: string, url: string): string | null {
  const anchor = doc.querySelector(`a[onclick*='${fragment}']`);
  const onclick = anchor?.getAttribute("onclick") ?? "";
  const match = /popUp\(\s*(['"])(.*?)\1/.exec(onclick);
  if (!match?.[2]) {
    return null;
  }
  // The target comes from an inline handler, so it only counts while it stays on this site,
  // exactly like the popup base in `popupBase`.
  return siteEndpointUrl(match[2].replace(/&amp;/g, "&"), url)?.href ?? null;
}

/**
 * The base the site's popups hang off.
 *
 * `base_url` comes from the page's inline script, so an off-site value would aim the rename window
 * elsewhere; it only counts while it resolves to the site's own domain. Without a usable value the
 * page's origin is the base, not its path: the popups live at the site root.
 */
function popupBase(declared: string | null, pageUrl: string): string {
  const resolved = declared === null ? null : siteEndpointUrl(declared, pageUrl);
  if (resolved !== null) {
    return resolved.href;
  }
  return new URL("/", pageUrl).href;
}

function parseActions(doc: Document, url: string): GalleryActions {
  const report = doc.querySelector<HTMLAnchorElement>("a[href*='report=select']");
  const expunge = doc.querySelector<HTMLAnchorElement>("a[href*='act=expunge']");
  const rename = doc.getElementById("renamelink");
  const base = popupBase(scriptValue(doc, "base_url"), url);
  const identity = galleryIdentity(url);
  const renameHref =
    identity === null || rename === null
      ? null
      : galleryPopupUrl(identity.gid, identity.token, "rename", base);

  return {
    archiverHref: popupTarget(doc, "archiver.php", url),
    torrentsHref: popupTarget(doc, "gallerytorrents.php", url),
    reportHref: anchorHref(report, url),
    expungeHref: anchorHref(expunge, url),
    renameHref,
  };
}

interface PagingInfo {
  prevHref: string | null;
  nextHref: string | null;
  summary: string;
  pageRange: PageRange | null;
  /** Thumbnails per site page, or null when the range line did not parse. */
  thumbPageSize: number | null;
  /** One-based thumbnail page shown, or null when the range line did not parse. */
  thumbPage: number | null;
  /** Thumbnail pages the gallery has, or null when the range line did not parse. */
  thumbPageCount: number | null;
}

function parsePaging(doc: Document, url: string): PagingInfo {
  const summary = textOf(doc.querySelector(".gpc"));
  const pageRange = parsePageRange(summary);
  if (pageRange === null) {
    return {
      prevHref: null,
      nextHref: null,
      summary,
      pageRange: null,
      thumbPageSize: null,
      thumbPage: null,
      thumbPageCount: null,
    };
  }

  const { start, end, total } = pageRange;

  const current = new URL(url);
  const rawPage = current.searchParams.get("p");
  const urlPage = rawPage === null ? 0 : Math.max(0, Number.parseInt(rawPage, 10) || 0);

  // The last page has fewer thumbnails; infer the real page size from `p`.
  const inferredSize = urlPage > 0 ? Math.round((start - 1) / urlPage) : 0;
  const pageSize = Math.max(1, inferredSize || end - start + 1);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = rawPage === null ? Math.max(0, Math.floor((start - 1) / pageSize)) : urlPage;

  const pageUrl = (index: number): string => zeroBasedPageUrl(current.href, index);

  return {
    prevHref: page > 0 ? pageUrl(page - 1) : null,
    nextHref: page + 1 < pageCount ? pageUrl(page + 1) : null,
    summary,
    pageRange,
    thumbPageSize: pageSize,
    thumbPage: page + 1,
    thumbPageCount: pageCount,
  };
}

/**
 * Parse a gallery page fetched for an infinite-scroll append.
 *
 * An append only needs the thumbnail rows and the next-page link, so this skips the tag, comment,
 * action and credential work the full parser does.
 */
export function parseGalleryThumbPage(
  doc: Document,
  url: string,
): { items: GalleryThumb[]; next: string | null } {
  return { items: parseThumbs(doc, url), next: parsePaging(doc, url).nextHref };
}

/**
 * Favorite folder the gallery sits in.
 *
 * Not favorited: `#fav` is empty and `#favoritelink` holds an image plus "Add to Favorites".
 * Favorited: the star gets a sprite offset for the folder and the link's only child is the folder
 * name, which is what the native button shows in place of the add link.
 */
function favoriteFromStar(doc: Document): FavoriteMark | null {
  const star = doc.querySelector<HTMLElement>("#fav div");
  const text = textOf(doc.getElementById("favoritelink"));
  const folder = text === "" || /^add to favorites$/i.test(text) ? null : text;
  const offset = /background-position:\s*0(?:px)?\s+-(\d+)px/i.exec(
    star?.getAttribute("style") ?? "",
  )?.[1];
  const index = offset === undefined ? null : Math.floor((Number(offset) - 2) / 19);
  const slot = index === null ? null : toFavoriteSlot(index);

  if (folder === null) {
    return star === null ? null : { kind: "star", slot };
  }
  return { kind: "folder", folder, slot };
}

export function parseGalleryPage(doc: Document, url: string): GalleryData {
  const identity = galleryIdentity(url);
  if (!identity) {
    throw new Error(`Invalid gallery URL: ${url}`);
  }

  const metadata = new Map<string, HTMLElement>();
  for (const row of doc.querySelectorAll("#gdd tr")) {
    const label = textOf(row.querySelector(".gdt1")).replace(/:$/, "");
    const value = row.querySelector<HTMLElement>(".gdt2");
    if (label && value) {
      metadata.set(label, value);
    }
  }

  const categoryNode = doc.querySelector<HTMLElement>("#gdc .cs");

  const tags = parseTags(doc, url);
  const thumbs = parseThumbs(doc, url);
  const paging = parsePaging(doc, url);

  const heading = textOf(doc.getElementById("gn"));
  // No layout throw here: `assertGalleryPage` is the one route gate (thumbnails must resolve),
  // so direct parser callers and the route agree on what a broken gallery is. A removed gallery
  // still serves a real 404 body, which the app's initial-load check catches before parsing.

  const alternateTitle = textOf(doc.getElementById("gj")) || null;
  const uploaderNode = doc.querySelector<HTMLAnchorElement>("#gdn a[href*='/uploader/']");
  const parentAnchor = metadata.get("Parent")?.querySelector("a") ?? null;
  const parentHref = anchorHref(parentAnchor, url);
  const lengthText = textOf(metadata.get("Length"));
  const ratingText = textOf(doc.getElementById("rating_label"));
  const ratingMatch = /Average:\s*([\d.]+)/i.exec(ratingText);
  const ratingCount =
    parseNumber(doc.getElementById("rating_count")?.textContent) ??
    parseNumber(metadata.get("Rating")?.textContent);
  const apiConfig = parseGalleryApiConfig(doc, url);
  const displayRating = Number.parseFloat(scriptValue(doc, "display_rating") ?? "");
  // The site colours the star sprite once the viewer has rated (`irr` red, `irg` green,
  // `irb` blue). While it still has the plain `ir` class, `display_rating` is the average.
  const ratingClass = doc.getElementById("rating_image")?.getAttribute("class") ?? "";
  const rated = /\bir[rgb]\b/.test(ratingClass);
  const ratingInfo: GalleryRating = {
    average: ratingMatch?.[1] ? Number.parseFloat(ratingMatch[1]) : null,
    votes: ratingCount,
    user: rated && Number.isFinite(displayRating) ? Math.min(5, Math.max(0, displayRating)) : null,
  };

  const coverNode = doc.querySelector("#gd1 div[style*='background']");

  return {
    url,
    gid: identity.gid,
    token: identity.token,
    title: parseTitle(heading),
    alternateTitle,
    category: categoryFromNode(categoryNode),
    uploader: uploaderNode
      ? { name: textOf(uploaderNode), href: anchorHref(uploaderNode, url) }
      : null,
    posted: textOf(metadata.get("Posted")) || null,
    parentHref,
    size: textOf(metadata.get("File Size")) || null,
    pageCount: parseNumber(lengthText),
    favCount: parseNumber(doc.getElementById("favcount")?.textContent),
    favorite: favoriteFromStar(doc),
    tags,
    thumbs,
    coverSrc: backgroundUrl(coverNode),
    coverSize: sizeFromStyle(coverNode),
    pageRange: paging.pageRange,
    thumbPageSize: paging.thumbPageSize,
    thumbPage: paging.thumbPage,
    thumbPageCount: paging.thumbPageCount,
    pageSummary: paging.pageRange === null && paging.summary !== "" ? paging.summary : null,
    prevHref: paging.prevHref,
    nextHref: paging.nextHref,
    comments: parseComments(doc, url),
    ratingInfo,
    actions: parseActions(doc, url),
    visible: ((): "Yes" | "No" | null => {
      const value = textOf(metadata.get("Visible"));
      return value === "Yes" || value === "No" ? value : null;
    })(),
    apiConfig,
  };
}
