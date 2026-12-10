import type { PageData, PageFileInfo } from "../types";
import { ParseMismatchError } from "./errors";
import { anchorHref, cleanText, parseCounterTotal, parseNumber } from "./helpers";
import { parseTitle } from "./title";

/**
 * The viewer's "Reload broken image" anchor calls `nl('39629-498785')`; older markup passed the
 * token unquoted. The token is not numeric, so matching `nl(\d+)` never finds it.
 */
const NL_TOKEN = /\bnl\(\s*(?:'([^']*)'|"([^"]*)"|([^'")\s]+))\s*\)/u;

/** The `N / M` counter text inside one scope, or null when the scope does not hold it. */
function findCounter(root: ParentNode | null): string | null {
  if (root === null) {
    return null;
  }
  const match = [...root.querySelectorAll("div, span, td")].find((node) =>
    /^\d+ \/ \d+$/.test(cleanText(node.textContent)),
  );
  return match === undefined ? null : cleanText(match.textContent);
}

function parseNlToken(doc: Document | HTMLElement): string | null {
  const anchor = doc.querySelector("#loadfail, a[onclick*='nl(']");
  const match = NL_TOKEN.exec(anchor?.getAttribute("onclick") ?? "");
  const token = match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
  return token === "" ? null : token;
}

/** The native info bar's file size, e.g. `1,234 KB :: 800 x 1200`. */
const FILE_SIZE = /(\d[\d,.]*)\s*(B|KB|KiB|MB|MiB|GB|GiB)\b/i;

/** The `800 x 1200` dimensions after the size separator. */
const FILE_DIMENSIONS = /::\s*(\d+)\s*x\s*(\d+)/;

/**
 * Parse one info-bar label into its structured form, once.
 *
 * The label stays verbatim for display; the byte size and dimensions are extracted here so the
 * prefetch budget and the continuous reader never re-parse the string.
 */
export function parsePageFileInfo(label: string): PageFileInfo {
  const size = FILE_SIZE.exec(label);
  const value = size === null ? Number.NaN : Number.parseFloat((size[1] ?? "").replace(/,/g, ""));
  const unit = (size?.[2] ?? "B").toUpperCase();
  const factor = unit.startsWith("G")
    ? 1024 ** 3
    : unit.startsWith("M")
      ? 1024 ** 2
      : unit.startsWith("K")
        ? 1024
        : 1;
  const bytes =
    size !== null && Number.isFinite(value) && value > 0 ? Math.round(value * factor) : null;
  const dimensions = FILE_DIMENSIONS.exec(label);
  const width = dimensions === null ? null : Number(dimensions[1]);
  const height = dimensions === null ? null : Number(dimensions[2]);
  return {
    label,
    bytes,
    width: width !== null && width > 0 ? width : null,
    height: height !== null && height > 0 ? height : null,
  };
}

export function parseViewer(doc: Document | HTMLElement, viewerUrl: string): PageData {
  const urlMatch = viewerUrl.match(/\/s\/([^/]+)\/(\d+)-(\d+)/);
  if (urlMatch === null) {
    throw new ParseMismatchError(`the viewer URL does not name a page: ${viewerUrl}`);
  }
  const pageHash = urlMatch[1] ?? "";
  const galleryId = urlMatch[2] ?? "";
  const pageNum = parseNumber(urlMatch[3]) ?? 1;

  const imgEl = doc.querySelector("#i3 a img, iframe + a img, .sni > a img");
  // Missing or empty reads as null, so consumers never have to guess whether "" means absent.
  const rawImgSrc = imgEl?.getAttribute("src") ?? "";
  const imgSrc = rawImgSrc === "" ? null : rawImgSrc;
  // Present only while the image server hands out a resized copy.
  const originalHref = anchorHref(doc.querySelector("a[href*='/fullimg/']"), viewerUrl);

  const nlToken = parseNlToken(doc);

  const anchorHrefs = [...doc.querySelectorAll<HTMLAnchorElement>('a[href*="/s/"]')].map((anchor) =>
    anchorHref(anchor, viewerUrl),
  );
  const hrefMatching = (n: number): string | null =>
    anchorHrefs.find((href) => href?.match(new RegExp(`-(${n})(\\?|$)`))) ?? null;

  // The native counter lives in the info bar; scan that first, then the whole document for the
  // layouts that move it. On a real viewer page the first scope is a few nodes, not the sidebar.
  const counterText = findCounter(doc.querySelector("#i2")) ?? findCounter(doc) ?? `${pageNum} / ?`;
  const totalPages = parseCounterTotal(counterText);

  const nextHref = (() => {
    // A known last page has no next page, whatever its image link does.
    if (totalPages !== null && pageNum >= totalPages) {
      return null;
    }
    const byNum = hrefMatching(pageNum + 1);
    if (byNum) {
      return byNum;
    }
    // The `#i3` anchor wraps the page image: mid-gallery it points at the next page, but on the
    // last page it points back at the gallery. Only a same-gallery viewer link for the next
    // page counts as "next"; anything else would navigate out of the reader.
    const i3Href = anchorHref(doc.querySelector("#i3 a"), viewerUrl);
    if (i3Href === null) {
      return null;
    }
    let pathname: string;
    try {
      pathname = new URL(i3Href).pathname;
    } catch {
      return null;
    }
    return new RegExp(`/s/[^/]+/\\d+-${pageNum + 1}/?$`).test(pathname) ? i3Href : null;
  })();

  const prevHref =
    pageNum <= 1
      ? null
      : (hrefMatching(pageNum - 1) ??
        (pageHash && galleryId
          ? `${new URL(viewerUrl).origin}/s/${pageHash}/${galleryId}-${pageNum - 1}`
          : null));

  const fileInfo = parsePageFileInfo(
    (() => {
      for (const el of doc.querySelector("#i2")?.querySelectorAll("div, span") ?? []) {
        const t = el.textContent.trim();
        if (/\d+ x \d+/.test(t) && t.includes("::")) {
          return (t.split("\n")[0] ?? t).trim();
        }
      }
      return "";
    })(),
  );

  const galleryHref = anchorHref(doc.querySelector('a[href*="/g/"]'), viewerUrl);

  const lastByImage = [...doc.querySelectorAll<HTMLAnchorElement>("a")].find((anchor) =>
    anchor.querySelector("img")?.getAttribute("src")?.includes("/l.png"),
  );
  const firstHref = pageNum <= 1 ? null : hrefMatching(1);
  const lastHref =
    totalPages !== null ? hrefMatching(totalPages) : anchorHref(lastByImage ?? null, viewerUrl);
  // The native link is a `prompt()` copy action, so the URL lives in the onclick string.
  const forumHref =
    anchorHref(doc.querySelector('a[href*="/forumtoken/"]'), viewerUrl) ??
    /'(https?:\/\/[^']*forumtoken[^']*)'/.exec(
      doc.querySelector('a[onclick*="forumtoken"]')?.getAttribute("onclick") ?? "",
    )?.[1] ??
    null;
  const searchHref = anchorHref(doc.querySelector('a[href*="f_shash="]'), viewerUrl);

  const galleryTitleElement = doc.querySelector("h1");
  const galleryTitle = cleanText(galleryTitleElement?.textContent);
  const parsedTitle = parseTitle(galleryTitle);

  return {
    viewerUrl,
    pageNum,
    counterText,
    totalPages,
    galleryTitle: parsedTitle,
    imgSrc,
    originalHref,
    nextHref,
    prevHref,
    firstHref,
    lastHref,
    fileInfo,
    galleryHref,
    nlToken,
    forumHref,
    searchHref,
  };
}
