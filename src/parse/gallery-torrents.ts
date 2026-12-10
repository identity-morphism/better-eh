import { anchorHref, colonFieldMap, pairedFieldMap, parseNumber, textOf } from "./helpers";
import { galleryHref, queryGalleryIdentity } from "./url";

/** One torrent form from `/gallerytorrents.php`. */
export interface GalleryTorrent {
  /** Hidden field the details POST carries. */
  gtid: string;
  /** File name printed on the tracker download link. */
  name: string;
  posted: string | null;
  size: string | null;
  seeds: number | null;
  peers: number | null;
  downloads: number | null;
  uploader: string | null;
  /** Absolute tracker download URL, or null when the form has no link. */
  downloadHref: string | null;
}

/** Parsed gallery torrent popup: the gallery title and every torrent offered for it. */
export interface GalleryTorrentsPage {
  /** Address this page was loaded from; the details POST targets it. */
  url: string;
  /** Gallery title above the forms; empty when the page has none. */
  title: string;
  /** In-app gallery address, when the page's query names a complete gallery. */
  galleryHref: string | null;
  torrents: readonly GalleryTorrent[];
}

/** The tracker link each form carries; its text is the torrent's file name. */
const DOWNLOAD_LINK = "a[href*='ehtracker.org/get/']";

/** The gallery address the page's `gid`/`t` query names, if both values are safe. */
function galleryHrefFrom(url: string): string | null {
  const identity = queryGalleryIdentity(url, "gid", "t");
  return identity === null ? null : galleryHref(identity);
}

function parseTorrent(form: Element, base: string): GalleryTorrent | null {
  const gtid = (form.querySelector<HTMLInputElement>("input[name='gtid']")?.value ?? "").trim();
  if (gtid === "") {
    return null;
  }

  const link = form.querySelector(DOWNLOAD_LINK);
  const fields = colonFieldMap(form);
  return {
    gtid,
    name: textOf(link),
    posted: fields.get("Posted") || null,
    size: fields.get("Size") || null,
    seeds: parseNumber(fields.get("Seeds")),
    peers: parseNumber(fields.get("Peers")),
    downloads: parseNumber(fields.get("Downloads")),
    uploader: fields.get("Uploader") ?? null,
    downloadHref: anchorHref(link, base),
  };
}

/**
 * Parse a `/gallerytorrents.php` popup.
 *
 * A gallery with no torrents renders the container without forms and with a notice; that case is an
 * empty list here, and `assertGalleryTorrentsPage` checks the notice. This parser never invents
 * rows, so a page whose forms no longer match the layout stays empty for the sanity check to
 * reject.
 */
export function parseGalleryTorrents(doc: Document, url: string): GalleryTorrentsPage {
  const container = doc.getElementById("torrentinfo");
  const torrents: GalleryTorrent[] = [];

  if (container !== null) {
    for (const form of container.querySelectorAll("form")) {
      const torrent = parseTorrent(form, url);
      if (torrent !== null) {
        torrents.push(torrent);
      }
    }
  }

  return {
    url,
    title: textOf(container?.querySelector("h1")),
    galleryHref: galleryHrefFrom(url),
    torrents,
  };
}

/** The details view the site answers a torrent-info POST with. */
export interface TorrentInfo {
  name: string;
  posted: string | null;
  size: string | null;
  seeds: number | null;
  /** Leechers currently connected; the site labels this row `DLers`. */
  peers: number | null;
  /** Finished downloads, labelled `Completes` on the page. */
  completes: number | null;
  uploader: string | null;
  /** Tracker link that records the reader's stats; null when the page does not offer one. */
  personalizedHref: string | null;
  /** Tracker link safe to hand to other people. */
  redistributableHref: string | null;
  /** The torrent's own comment block, collapsed to one line; empty when there is none. */
  comments: string;
}

/** The first anchor under `root` whose text matches `label`. */
function labeledHref(root: Element, label: RegExp, base: string): string | null {
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (label.test(textOf(anchor))) {
      const href = anchorHref(anchor, base);
      if (href !== null) {
        return href;
      }
    }
  }
  return null;
}

/**
 * Parse the details page a torrent-info POST returns.
 *
 * Null means the response carried no info block at all (the site answers an unknown torrent with
 * the index or a notice); a block missing an individual field still yields a row with empty fields,
 * because partial data beats hiding the whole torrent.
 */
export function parseTorrentInfo(doc: Document, base: string): TorrentInfo | null {
  const container = doc.getElementById("torrentinfo");
  const table = container?.querySelector("#ett") ?? null;
  if (container === null || table === null) {
    return null;
  }

  const fields = pairedFieldMap(table);
  return {
    name: textOf(container.querySelector("h1")),
    posted: fields.get("posted") || null,
    size: fields.get("size") || null,
    seeds: parseNumber(fields.get("seeds")),
    peers: parseNumber(fields.get("dlers")),
    completes: parseNumber(fields.get("completes")),
    uploader: fields.get("uploader") ?? null,
    personalizedHref: labeledHref(container, /personalized/iu, base),
    redistributableHref: labeledHref(container, /redistributable/iu, base),
    comments: textOf(container.querySelector("#etd")),
  };
}
