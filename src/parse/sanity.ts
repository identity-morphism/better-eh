import type { GalleryData, ListPageData, PageData } from "../types";
import type { ArchivePage } from "./archive";
import { ParseMismatchError } from "./errors";
import type { FavoritesPage } from "./favorites";
import type { GalleryTorrentsPage } from "./gallery-torrents";
import { EMPTY_LIST, EMPTY_TORRENTS } from "./helpers";
import type { HomePage } from "./home";
import type { MyTagsPage } from "./my-tags";
import type { NewsPage } from "./news";
import type { ToplistPage } from "./toplist";
import type { TorrentPage } from "./torrents";
import type { UconfigSection } from "./uconfig";

/**
 * Post-parse checks for the owned views.
 *
 * Each view is written against one site layout. These checks reject a page whose markup no longer
 * produces the data the view needs, so the app can open the site's own page instead of rendering an
 * empty shell. A legitimate empty result set is not a mismatch.
 *
 * Checks that read the document accept `Document | null`: the routes' viewer load path has parsed
 * data but no document to hand over, so a missing document reads as missing markup (fail closed)
 * rather than forcing a cast at the call site. The viewer check itself needs no document.
 */

/**
 * A viewer page must still carry some viewer structure: an image, a page total, or a link.
 *
 * The image alone is deliberately not gated: a missing image is a broken-image retry (the `nl`
 * ladder owns it), not a layout break, and ejecting the whole reader to the native page for one bad
 * image would lose the retry affordance the site itself offers. Real layouts vary in which markers
 * they carry (the next-fallback layout has an image and navigation but no counter or gallery link),
 * so the gate fires only when every marker is gone. `prevHref` is not a marker: the parser
 * synthesizes it from the URL for any page after the first, markup or not.
 */
export function assertViewerPage(data: PageData): void {
  if (
    data.imgSrc === null &&
    data.totalPages === null &&
    data.galleryHref === null &&
    data.nextHref === null &&
    data.firstHref === null &&
    data.lastHref === null
  ) {
    throw new ParseMismatchError("the viewer layout markers are missing");
  }
}

/**
 * A gallery page must resolve its page thumbnails.
 *
 * This is the one layout gate for galleries (the parser does not throw): a layout the selectors no
 * longer know leaves no thumbnail row, and rendering that as an empty gallery would present a dead
 * page as real, so the app hands the reader the site's own page instead.
 */
export function assertGalleryPage(data: GalleryData): void {
  if (data.thumbs.length === 0) {
    throw new ParseMismatchError("the page thumbnails are missing");
  }
}

/** A listing must carry the site's search chrome; an empty result set needs its notice. */
export function assertListPage(data: ListPageData, doc: Document | null): void {
  if (!doc?.querySelector(".searchtext, #searchbox, table.itg, .gl1t")) {
    throw new ParseMismatchError("the search and results markup is missing");
  }
  if (data.items.length === 0 && !EMPTY_LIST.test(data.resultText ?? "")) {
    throw new ParseMismatchError("there are no items and no empty-result notice");
  }
}

/** A news page must carry the news table and at least one section or entry. */
export function assertNewsPage(data: NewsPage, doc: Document | null): void {
  if (!doc?.querySelector("#nt")) {
    throw new ParseMismatchError("the news table is missing");
  }
  if (data.status === null && data.changelog === null && data.entries.length === 0) {
    throw new ParseMismatchError("there are no news sections or entries");
  }
}

/** A torrent index must carry the results table; an empty index needs its summary line. */
export function assertTorrentsPage(data: TorrentPage, doc: Document | null): void {
  if (!doc?.querySelector("table.itg")) {
    throw new ParseMismatchError("the torrent table is missing");
  }
  if (data.rows.length > 0) {
    return;
  }
  // `parseTorrents` keeps only "Showing A - B of C" lines, so a plain notice is still on the page.
  const summary = data.summary ?? doc.querySelector("p.ip")?.textContent.trim() ?? "";
  if (!EMPTY_TORRENTS.test(summary)) {
    throw new ParseMismatchError("there are no rows and no empty-result summary");
  }
}

/** The folder tab row is on every real favorites page, even when the active folder is empty. */
export function assertFavoritesPage(data: FavoritesPage): void {
  if (data.folders.length === 0) {
    throw new ParseMismatchError("the favorite-folder tabs are missing");
  }
}

/** The overview lists sections; a category lists its ranked entries. */
export function assertToplistPage(data: ToplistPage): void {
  if (data.kind === "category") {
    if (data.entries.length === 0) {
      throw new ParseMismatchError("the ranked entries are missing");
    }
    return;
  }
  if (data.sections.length === 0) {
    throw new ParseMismatchError("the toplist sections are missing");
  }
}

/** The archive chooser always carries its container and at least one download form. */
export function assertArchivePage(data: ArchivePage, doc: Document | null): void {
  if (!doc?.getElementById("db")) {
    throw new ParseMismatchError("the archiver container is missing");
  }
  if (data.original === null && data.resample === null) {
    throw new ParseMismatchError("the archive download forms are missing");
  }
}

/** A settings page must resolve at least one section of the form. */
export function assertSettingsPage(data: readonly UconfigSection[]): void {
  if (data.length === 0) {
    throw new ParseMismatchError("the settings form is missing");
  }
}

/** My Home always carries the account boxes; the login wall and a changed layout do not. */
export function assertHomePage(data: HomePage, doc: Document | null): void {
  if (!doc?.querySelector(".stuffbox")) {
    throw new ParseMismatchError("the account boxes are missing");
  }
  if (data.sections.length === 0) {
    throw new ParseMismatchError("no account sections were parsed");
  }
}

/** The gallery torrent popup must carry its container; a gallery with no torrents needs a notice. */
export function assertGalleryTorrentsPage(data: GalleryTorrentsPage, doc: Document | null): void {
  const container = doc?.getElementById("torrentinfo") ?? null;
  if (container === null) {
    throw new ParseMismatchError("the torrent container is missing");
  }
  if (data.torrents.length > 0) {
    return;
  }
  if (!EMPTY_TORRENTS.test(container.textContent)) {
    throw new ParseMismatchError("there are no torrents and no empty notice");
  }
}

/** My Tags always renders its container; an empty tag list is a valid page. */
export function assertMyTagsPage(_data: MyTagsPage, doc: Document | null): void {
  if (!doc?.getElementById("usertags_outer")) {
    throw new ParseMismatchError("the user-tag container is missing");
  }
}
