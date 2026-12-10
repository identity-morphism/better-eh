/**
 * The site's numeric pager.
 *
 * Listing pages carry one of two pager tables (`table.ptt` or `table.ptb`): the current page sits
 * in a `.ptds` cell, page links are cells whose whole text is a number, and the arrows are anchors
 * labelled `<` and `>`.
 */

import type { PageRange } from "../types";
import { anchorHref, parseNumber, textOf } from "./helpers";

export type { PageRange } from "../types";

/**
 * Parse the site's "Showing A - B of C<suffix>" summary once.
 *
 * The gallery and torrent index print the same line, so the range parser lives here and both
 * parsers share it. The suffix is kept verbatim because some layouts add a noun ("images") and
 * others stop at the total.
 */
export function parsePageRange(text: string): PageRange | null {
  const match = /^Showing\s+([\d,]+)\s*-\s*([\d,]+)\s+of\s+([\d,]+)(.*)$/iu.exec(text.trim());
  if (!match?.[1] || !match[2] || !match[3]) {
    return null;
  }
  const start = parseNumber(match[1]);
  const end = parseNumber(match[2]);
  const total = parseNumber(match[3]);
  if (start === null || end === null || total === null) {
    return null;
  }
  return { start, end, total, suffix: match[4] ?? "" };
}

/** Format a page range the way the site prints it, with thousands separators. */
export function formatPageRange(range: PageRange): string {
  const number = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
  const total = number(range.total);
  return `Showing ${number(range.start)} - ${number(range.end)} of ${total}${range.suffix}`;
}

/** Everything one pager table says, read in a single walk over its cells and anchors. */
export interface PagerData {
  /** Page numbers shown, in display order. */
  pages: number[];
  /** The largest page number shown (the site prints the total last), or null when none shown. */
  total: number | null;
  /** The page the pager marks as current, or null when it marks none. */
  current: number | null;
  prevHref: string | null;
  nextHref: string | null;
}

/** The pager table on a page, in document order. */
export function pagerTable(doc: Document): Element | null {
  return doc.querySelector("table.ptt, table.ptb");
}

/** Read page numbers, the current page and both arrows in one pass over the pager table. */
export function pagerData(table: Element | null, base: string): PagerData {
  const data: PagerData = { pages: [], total: null, current: null, prevHref: null, nextHref: null };
  if (!table) {
    return data;
  }

  for (const node of table.querySelectorAll("td, a[href]")) {
    if (node.tagName === "TD") {
      const text = textOf(node);
      if (/^\d+$/.test(text)) {
        data.pages.push(Number.parseInt(text, 10));
      }
      if (data.current === null && node.classList.contains("ptds")) {
        data.current = parseNumber(text);
      }
      continue;
    }

    const label = textOf(node);
    if (label === "<" && data.prevHref === null) {
      data.prevHref = anchorHref(node, base);
    } else if (label === ">" && data.nextHref === null) {
      data.nextHref = anchorHref(node, base);
    }
  }

  data.total = data.pages.length === 0 ? null : Math.max(...data.pages);
  return data;
}
