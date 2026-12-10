import { SITE_PATHS } from "../site";
import type { CategoryRef } from "../types";
import { anchorHref, cleanText, parseNumber, rowCells, tdCells, textOf } from "./helpers";
import { parseListPage } from "./list";
import { pagerData, pagerTable } from "./pager";
import { galleryIdentity, safeUrl } from "./url";

export interface ToplistTab {
  label: string;
  href: string;
  /** Period group the tab belongs to, or null when it is ungrouped. */
  group: string | null;
  active: boolean;
}

/** One ranked row: a gallery result, a user row, or a bare overview row. */
export type ToplistEntry =
  | {
      kind: "gallery";
      rank: number;
      label: string;
      href: string;
      gid: string;
      /** View count shown after the rank, or null when the row prints none. */
      score: string | null;
      uploader: string | null;
      uploaderHref: string | null;
      posted: string | null;
      pages: number | null;
      category: CategoryRef | null;
      torrentsHref: string | null;
    }
  | {
      kind: "user";
      rank: number;
      label: string;
      href: string | null;
      /** Score shown after the rank, or null when the row prints none. */
      score: string | null;
    }
  | {
      kind: "overview";
      rank: number;
      label: string;
      href: string | null;
      gid: string | null;
    };

export interface ToplistSection {
  title: string;
  entries: readonly ToplistEntry[];
}

/** Numeric pagination of one category list (`?tl=N&p=N`). */
interface ToplistPager {
  page: number;
  pages: number;
  prevHref: string | null;
  nextHref: string | null;
}

/** `/toplist.php` itself: every category and period as a block of top ten entries. */
export interface ToplistOverview {
  kind: "overview";
  tabs: readonly ToplistTab[];
  sections: readonly ToplistSection[];
}

/** `/toplist.php?tl=N`: a single ranked category list. */
export interface ToplistCategory {
  kind: "category";
  /** Address this page was loaded from; the view builds page links from it. */
  url: string;
  tabs: readonly ToplistTab[];
  title: string;
  entries: readonly ToplistEntry[];
  pager: ToplistPager | null;
}

export type ToplistPage = ToplistOverview | ToplistCategory;

/** The seven ranked categories and the tens digit of their `tl` values. */
const RANK_CATEGORIES: ReadonlyArray<{ base: number; name: string }> = [
  { base: 10, name: "Galleries" },
  { base: 20, name: "Uploader" },
  { base: 30, name: "Tagging" },
  { base: 40, name: "Hentai@Home" },
  { base: 50, name: "EHTracker" },
  { base: 60, name: "Cleanup" },
  { base: 70, name: "Rating & Reviewing" },
];

/** Periods in page order: `tl` values end in 1, 2, 3 or 5. */
const PERIODS: ReadonlyArray<{ digit: string; name: string }> = [
  { digit: "1", name: "All-Time" },
  { digit: "2", name: "Past Year" },
  { digit: "3", name: "Past Month" },
  { digit: "5", name: "Yesterday" },
];

interface TabSource {
  key: string;
  href: string;
  label: string;
}

function periodFor(key: string, label: string): string | null {
  const digit = key.slice(-1);
  const byDigit = PERIODS.find((period) => period.digit === digit);
  if (byDigit) {
    return byDigit.name;
  }
  return PERIODS.find((period) => label.endsWith(period.name))?.name ?? null;
}

function labelFor(rawLabel: string, period: string | null): string {
  if (period !== null && rawLabel.endsWith(period)) {
    const stripped = cleanText(rawLabel.slice(0, -period.length));
    if (stripped !== "") {
      return stripped;
    }
  }
  return rawLabel;
}

/** The `tl` value of a URL, or null when it is absent or unparsable. */
function toplistKey(url: string | null): string | null {
  return url === null ? null : (safeUrl(url)?.searchParams.get("tl") ?? null);
}

function buildTabs(sources: readonly TabSource[], requested: string | null): ToplistTab[] {
  const seen = new Set<string>();
  const tabs: ToplistTab[] = [];

  for (const source of sources) {
    if (seen.has(source.key)) {
      continue;
    }
    seen.add(source.key);
    const group = periodFor(source.key, source.label);
    tabs.push({
      label: labelFor(source.label, group),
      href: source.href,
      group,
      active: source.key === requested,
    });
  }

  return tabs;
}

/** The full toplist catalogue, for category pages that link only their own list. */
function catalogueSources(url: string): TabSource[] {
  const base = safeUrl(url);
  const sources: TabSource[] = [];
  for (const category of RANK_CATEGORIES) {
    for (const period of PERIODS) {
      const key = String(category.base + Number.parseInt(period.digit, 10));
      const path = `${SITE_PATHS.toplist}?tl=${key}`;
      sources.push({
        key,
        href: base ? new URL(path, base).href : path,
        label: `${category.name} ${period.name}`,
      });
    }
  }
  return sources;
}

interface Metric {
  rank: number;
  score: string | null;
}

/** Rank and score/view count per gallery id, from the leading cell of each results row. */
function galleryMetrics(doc: Document, url: string): Map<string, Metric> {
  const metrics = new Map<string, Metric>();

  for (const row of doc.querySelectorAll("table.itg tr")) {
    let cell: Element | undefined;
    for (const candidate of rowCells(row)) {
      if (candidate.tagName === "TD") {
        cell = candidate;
        break;
      }
    }
    if (!cell) {
      continue;
    }
    const gid = galleryIdentity(anchorHref(row.querySelector("a[href*='/g/']"), url))?.gid;
    if (!gid) {
      continue;
    }
    let rank: number | null = null;
    let score: string | null = null;
    let index = 0;
    for (const line of cell.querySelectorAll("p")) {
      const text = textOf(line);
      if (index === 0) {
        rank = parseNumber(text);
      } else if (index === 1) {
        score = text || null;
        break;
      }
      index++;
    }
    metrics.set(gid, { rank: rank ?? metrics.size + 1, score });
  }

  return metrics;
}

/** Gallery rows: reuse the results-table parser, then attach each row's toplist rank. */
function galleryEntries(doc: Document, url: string): ToplistEntry[] {
  const page = parseListPage(doc, url);
  const metrics = galleryMetrics(doc, url);

  return page.items.map((item, index) => {
    const metric = metrics.get(item.gid);
    return {
      kind: "gallery" as const,
      rank: metric?.rank ?? index + 1,
      label: item.title.primary,
      href: item.href,
      gid: item.gid,
      score: metric?.score ?? null,
      uploader: item.uploader,
      uploaderHref: item.uploaderHref,
      posted: item.posted,
      pages: item.pages,
      category: item.category,
      torrentsHref: item.torrentsHref,
    };
  });
}

/** User rows: two rank/score/name triplets per row on uploader-style lists. */
function userEntries(doc: Document, url: string): ToplistEntry[] {
  const entries: ToplistEntry[] = [];

  for (const row of doc.querySelectorAll("table.itg tr")) {
    const ranks: Element[] = [];
    const scores: Element[] = [];
    const links: Array<Element | null> = [];
    for (const cell of tdCells(row)) {
      if (cell.classList.contains("dr")) {
        ranks.push(cell);
      } else if (cell.classList.contains("ds")) {
        scores.push(cell);
      } else if (cell.classList.contains("du")) {
        links.push(cell.querySelector("a[href]"));
      }
    }

    for (const [index, cell] of ranks.entries()) {
      const rank = parseNumber(cell.textContent);
      if (rank === null) {
        continue;
      }
      const anchor = links[index] ?? null;
      entries.push({
        kind: "user",
        rank,
        label: textOf(anchor) || textOf(cell),
        href: anchorHref(anchor, url),
        score: textOf(scores[index]) || null,
      });
    }
  }

  return entries.sort((a, b) => a.rank - b.rank);
}

function parsePager(doc: Document, url: string): ToplistPager | null {
  const table = pagerTable(doc);
  if (!table) {
    return null;
  }
  const data = pagerData(table, url);
  return {
    page: data.current ?? 1,
    pages: data.total ?? 1,
    prevHref: data.prevHref,
    nextHref: data.nextHref,
  };
}

function parseEntries(block: Element, url: string): ToplistEntry[] {
  const entries: ToplistEntry[] = [];

  for (const row of block.querySelectorAll("tr")) {
    const cells = rowCells(row);
    let rankNode: Element | null = null;
    let anyAnchor: Element | null = null;
    let tunAnchor: Element | null = null;
    for (const cell of cells) {
      if (cell.tagName !== "TD") {
        continue;
      }
      if (rankNode === null && cell.classList.contains("pso")) {
        rankNode = cell;
      }
      anyAnchor ??= cell.querySelector("a[href]");
      tunAnchor ??= cell.querySelector("div.tun a[href]");
    }
    const anchor = tunAnchor ?? anyAnchor;
    if (!rankNode && !anchor) {
      continue;
    }

    const href = anchorHref(anchor, url);
    const lastCell = cells[cells.length - 1];
    const label =
      textOf(anchor) || cleanText(lastCell?.tagName === "TD" ? lastCell.textContent : undefined);
    if (label === "" && href === null) {
      continue;
    }

    entries.push({
      kind: "overview",
      rank: parseNumber(rankNode?.textContent) ?? entries.length + 1,
      label,
      href,
      gid: galleryIdentity(href)?.gid ?? null,
    });
  }

  return entries;
}

function parseOverview(doc: Document, url: string): ToplistOverview {
  const sections: ToplistSection[] = [];
  const anchors: Element[] = [];
  for (const block of doc.querySelectorAll(".tdo")) {
    const blockAnchors = block.querySelectorAll("p a[href]");
    for (const anchor of blockAnchors) {
      anchors.push(anchor);
    }
    const title = textOf(blockAnchors[0]);
    const entries = parseEntries(block, url);
    if (title === "" && entries.length === 0) {
      continue;
    }
    sections.push({ title, entries });
  }

  const sources: TabSource[] = [];
  for (const anchor of anchors) {
    const href = anchorHref(anchor, url);
    const key = toplistKey(href);
    if (href !== null && key !== null) {
      sources.push({ key, href, label: textOf(anchor) });
    }
  }

  const tabs = buildTabs(sources, toplistKey(url));
  return { kind: "overview", tabs, sections };
}

function categoryTitle(doc: Document): string {
  const crumb = textOf(doc.querySelector("h1.ih a[href*='tl=']"));
  return crumb !== "" ? crumb : textOf(doc.querySelector("h1.ih"));
}

function parseCategory(doc: Document, url: string): ToplistCategory {
  const tabs = buildTabs(catalogueSources(url), toplistKey(url));
  // Gallery rows carry gallery links; uploader-style rows only have rank/score/name cells. Picking
  // the layout here keeps the list parser from walking a table it cannot contribute to.
  const entries = doc.querySelector("table.itg a[href*='/g/']")
    ? galleryEntries(doc, url)
    : userEntries(doc, url);

  return {
    kind: "category",
    url,
    tabs,
    title: categoryTitle(doc),
    entries,
    pager: parsePager(doc, url),
  };
}

/** Parse either toplist shape: the `/toplist.php` overview or one `?tl=N` category list. */
export function parseToplist(doc: Document, url: string): ToplistPage {
  if (doc.querySelector(".tdo")) {
    return parseOverview(doc, url);
  }
  if (doc.querySelector("table.itg")) {
    return parseCategory(doc, url);
  }
  return { kind: "overview", tabs: [], sections: [] };
}
