import type { PageData } from "../types";
import { anchorHref } from "./helpers";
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
    /^\d+ \/ \d+$/.test(node.textContent.trim()),
  );
  return match?.textContent.trim() ?? null;
}

function parseNlToken(doc: Document | HTMLElement): string | null {
  const anchor = doc.querySelector("#loadfail, a[onclick*='nl(']");
  const match = NL_TOKEN.exec(anchor?.getAttribute("onclick") ?? "");
  const token = match?.[1] ?? match?.[2] ?? match?.[3] ?? "";
  return token === "" ? null : token;
}

export function parseViewer(doc: Document | HTMLElement, viewerUrl: string): PageData {
  const [, pageHash = "", galleryId = "", rawNum = "1"] =
    viewerUrl.match(/\/s\/([^/]+)\/(\d+)-(\d+)/) ?? [];
  const pageNum = parseInt(rawNum, 10);

  const imgEl = doc.querySelector("#i3 a img, iframe + a img, .sni > a img");
  const imgSrc = imgEl?.getAttribute("src") ?? "";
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
  const totalPages = Number.parseInt(/\/\s*(\d+)\s*$/.exec(counterText)?.[1] ?? "", 10);

  const nextHref = (() => {
    // A known last page has no next page, whatever its image link does.
    if (Number.isFinite(totalPages) && totalPages > 0 && pageNum >= totalPages) {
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

  const fileInfo = (() => {
    for (const el of doc.querySelector("#i2")?.querySelectorAll("div, span") ?? []) {
      const t = el.textContent.trim();
      if (/\d+ x \d+/.test(t) && t.includes("::")) {
        return (t.split("\n")[0] ?? t).trim();
      }
    }
    return "";
  })();

  const galleryHref = anchorHref(doc.querySelector('a[href*="/g/"]'), viewerUrl) ?? "#";

  const lastByImage = [...doc.querySelectorAll<HTMLAnchorElement>("a")].find((anchor) =>
    anchor.querySelector("img")?.getAttribute("src")?.includes("/l.png"),
  );
  const firstHref = pageNum <= 1 ? null : hrefMatching(1);
  const lastHref =
    Number.isFinite(totalPages) && totalPages > 0
      ? hrefMatching(totalPages)
      : anchorHref(lastByImage ?? null, viewerUrl);
  // The native link is a `prompt()` copy action, so the URL lives in the onclick string.
  const forumHref =
    anchorHref(doc.querySelector('a[href*="/forumtoken/"]'), viewerUrl) ??
    /'(https?:\/\/[^']*forumtoken[^']*)'/.exec(
      doc.querySelector('a[onclick*="forumtoken"]')?.getAttribute("onclick") ?? "",
    )?.[1] ??
    null;
  const searchHref = anchorHref(doc.querySelector('a[href*="f_shash="]'), viewerUrl);

  const galleryTitleElement = doc.querySelector("h1");
  const galleryTitle = galleryTitleElement?.textContent.trim() ?? "Untitled";
  const parsedTitle = parseTitle(galleryTitle);

  return {
    viewerUrl,
    pageNum,
    counterText,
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
