import type { KeyMap } from "./keymap-schema";
import type { Category } from "./parse/query";
import type { ScalarSettings } from "./settings-schema";
import type { NamespaceId } from "./tags/model";

/** A site category as its table declares it: name, class, bit and listing path. */
export type CategoryRef = Category;

export interface TitleMetadata {
  text: string;
  type: "artist" | "event" | "tag" | "parody" | "anthology" | "lang";
}

export interface ParsedTitle {
  readonly leading: readonly TitleMetadata[];
  primary: string;
  secondary: string | null;
  readonly trailing: readonly TitleMetadata[];
}

/**
 * The viewer info bar (`1,234 KB :: 800 x 1200`) parsed once at the edge.
 *
 * `label` is the verbatim text the HUD prints; `bytes` and `dimensions` are the numbers downstream
 * consumers (the prefetch budget, the continuous reader's aspect estimate) consume directly instead
 * of re-parsing the label with their own regexes.
 */
export interface PageFileInfo {
  label: string;
  bytes: number | null;
  /** Image dimensions the info bar declares, both or neither. */
  dimensions: { width: number; height: number } | null;
}

export interface PageData {
  viewerUrl: string;
  pageNum: number;
  counterText: string;
  /** Page total parsed from `counterText` once, or null when the counter carries none. */
  totalPages: number | null;
  galleryTitle: ParsedTitle;
  /** The page image address, or null when the viewer markup carried none (never invented). */
  imgSrc: string | null;
  /** The site's "Download original" URL, when the viewer served a resized image. */
  originalHref: string | null;
  nextHref: string | null;
  prevHref: string | null;
  /** First and last pages of the gallery, as the native viewer's end arrows link them. */
  firstHref: string | null;
  lastHref: string | null;
  fileInfo: PageFileInfo;
  galleryHref: string | null;
  nlToken: string | null;
  /** Native "Get forum image link" page. */
  forumHref: string | null;
  /** Native "Show galleries with this image" search. */
  searchHref: string | null;
}

export interface TagRef {
  name: string;
  href: string | null;
  /** The site's editorial note after the tag's pipe, or null when the tag has none. */
  note: string | null;
}

/**
 * A tag namespace as parsed: a known site namespace by id, or the raw label the page printed when
 * it names none the app knows. Resolved once at the parse edge (see `tagNamespaceRef` in
 * `tags/model.ts`), so views never re-resolve spellings or aliases.
 */
export type TagNamespaceRef = { kind: "known"; id: NamespaceId } | { kind: "raw"; raw: string };

export interface TagGroup {
  ns: TagNamespaceRef;
  tags: TagRef[];
}

export interface GalleryThumb {
  href: string | null;
  label: number;
  sprite: string;
  x: number;
  /** Tile size the sprite declares, or null when the tile carries none (never invented). */
  size: { width: number; height: number } | null;
  spriteCount: number;
}

/**
 * One run of a comment body: plain text, or a link the site (or a bare URL) carried.
 *
 * `body` keeps the whole comment as plain text for the edit box; segments are what renders, so a
 * link stays a link instead of flattening into the surrounding words.
 */
export type CommentSegment =
  { kind: "text"; text: string } | { kind: "link"; text: string; href: string };

/** One comment block from the gallery page. */
export interface GalleryComment {
  id: number;
  author: string;
  authorHref: string | null;
  posted: string;
  readonly body: string;
  /** The body as text and link runs, in order; joining their `text` gives the plain `body`. */
  readonly segments: readonly CommentSegment[];
  score: number | null;
  votes: string | null;
  uploader: boolean;
  /** The site rendered an Edit control, which it only does for the signed-in author. */
  editable: boolean;
}

/** Aggregate and per-user rating details. */
export interface GalleryRating {
  /** The gallery average, 0–5 stars. */
  average: number | null;
  votes: number | null;
  /**
   * The signed-in user's own rating in stars (0.5 steps), or null while they have not rated. The
   * site puts the average into `display_rating` until then, so only the rated class on
   * `#rating_image` tells the two apart.
   */
  user: number | null;
}

/** Native action links shown under the gallery metadata. */
export interface GalleryActions {
  archiverHref: string | null;
  torrentsHref: string | null;
  reportHref: string | null;
  expungeHref: string | null;
  renameHref: string | null;
}

/** Inline-script credentials the gallery API expects on every mutation. */
export interface GalleryApiConfig {
  apiUrl: string;
  apiUid: string;
  apiKey: string;
  gid: string;
  token: string;
}

/** One page's slice of the site's "Showing A - B of C" summary. */
export interface PageRange {
  start: number;
  end: number;
  total: number;
  /** Everything after the total, verbatim (e.g. " images"); empty when the line ends there. */
  suffix: string;
}

export interface GalleryData {
  url: string;
  gid: string;
  token: string;
  title: ParsedTitle;
  alternateTitle: string | null;
  category: CategoryRef | null;
  uploader: { name: string; href: string | null } | null;
  posted: string | null;
  parentHref: string | null;
  size: string | null;
  pageCount: number | null;
  favCount: number | null;
  /** Favorite folder the gallery sits in, or null when it is not favorited. */
  favorite: FavoriteMark | null;
  readonly tags: readonly TagGroup[];
  readonly thumbs: readonly GalleryThumb[];
  coverSrc: string | null;
  /** Size `#gd1` declares for the cover; the cover box keeps this aspect instead of a fixed one. */
  coverSize: { width: number; height: number } | null;
  /** The site's "Showing A - B of C" line parsed once; format it at render when present. */
  pageRange: PageRange | null;
  /**
   * Thumbnails per site page, inferred once at parse time from the range line and the `?p=` address
   * (a short last page still reports the full size). Null when the range line did not parse, so no
   * caller re-infers it from the address.
   */
  thumbPageSize: number | null;
  /**
   * One-based thumbnail page this data shows, and how many thumbnail pages the gallery has, both
   * inferred once at parse time from the range line and the `?p=` address. Null when the range line
   * did not parse, so no caller re-derives pagination from the address.
   */
  thumbPage: number | null;
  thumbPageCount: number | null;
  /** The summary line verbatim when it does not parse as a range; otherwise null. */
  pageSummary: string | null;
  prevHref: string | null;
  nextHref: string | null;
  comments: readonly GalleryComment[];
  ratingInfo: GalleryRating;
  actions: GalleryActions;
  /** The site's `Visible` metadata ("Yes"/"No"), or null when the row is absent or unrecognized. */
  visible: "Yes" | "No" | null;
  /** Null on pages without the inline API script (anonymous/older layouts). */
  apiConfig: GalleryApiConfig | null;
}

/** One of the site's ten favorite-folder slots. */
export type FavoriteSlot = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** The slot for a decoded folder index, or null when it names no slot. */
export function toFavoriteSlot(value: number): FavoriteSlot | null {
  return Number.isInteger(value) && value >= 0 && value <= 9 ? (value as FavoriteSlot) : null;
}

/**
 * Favorite mark the site paints on a result row: either the folder it prints (with its slot decoded
 * from the inline colour or sprite offset, or null when unknown), or a bare star whose folder the
 * page did not name. The outer null on consumers means not favorited, so a star with an unknown
 * slot is this type's second arm, never a null-filled folder arm.
 */
export type FavoriteMark =
  | { kind: "folder"; folder: string; slot: FavoriteSlot | null }
  | { kind: "star"; slot: FavoriteSlot | null };

export interface ListItem {
  href: string;
  gid: string;
  token: string;
  title: ParsedTitle;
  coverSrc: string | null;
  /** Size the site pins on the thumbnail, so the card keeps its aspect instead of cropping it. */
  coverSize: { width: number; height: number } | null;
  /** Average rating in half-star steps, or null when the site shows no stars. */
  rating: number | null;
  category: CategoryRef | null;
  uploader: string | null;
  /** Uploader profile link, when the row carries one. */
  uploaderHref: string | null;
  posted: string | null;
  pages: number | null;
  /** Torrent-search link the site shows on rows with torrents. */
  torrentsHref: string | null;
  /** Favorite folder mark, or null when the site showed none (signed out, or not favorited). */
  favorite: FavoriteMark | null;
}

export interface ListPageData {
  url: string;
  items: ListItem[];
  nextHref: string | null;
  prevHref: string | null;
  resultText: string | null;
}

export interface UserSettings extends ScalarSettings {
  keymap: KeyMap;
}
