import { anchorHref, cleanText, textOf, walkText } from "./helpers";

export interface NewsBlock {
  title: string;
  href: string | null;
  paragraphs: readonly string[];
}

export interface NewsEntry extends NewsBlock {
  date: string;
  commentsLabel: string | null;
  commentsHref: string | null;
}

export interface NewsPage {
  url: string;
  status: NewsBlock | null;
  changelog: NewsBlock | null;
  entries: readonly NewsEntry[];
}

/** Block-level tags whose boundaries become paragraph breaks. */
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  "DIV",
  "P",
  "LI",
  "UL",
  "OL",
  "TABLE",
  "TR",
  "TD",
  "H1",
  "H2",
  "H3",
]);

function collectText(node: Node): string {
  let text = "";
  walkText(
    node,
    {
      // Source indentation is not a paragraph; only `<br>` and block tags split.
      onText: (run) => {
        text += run.replace(/\s+/gu, " ");
      },
      onBreak: () => {
        text += "\n";
      },
      onBlock: () => {
        text += "\n";
      },
    },
    BLOCK_TAGS,
  );
  return text;
}

/** Text of one news body, one cleaned line per paragraph; links become their labels. */
function newsParagraphs(node: Element | null): string[] {
  if (node === null) {
    return [];
  }
  return collectText(node)
    .split("\n")
    .map(cleanText)
    .filter((line) => line !== "");
}

function blockFrom(container: Element | null, base: string): NewsBlock | null {
  if (container === null) {
    return null;
  }
  const titleNode = container.querySelector("h2 a");
  const body = container.querySelector(".nwi");
  const title = textOf(titleNode);
  if (title === "" || body === null) {
    return null;
  }
  return {
    title,
    href: anchorHref(titleNode, base),
    paragraphs: newsParagraphs(body),
  };
}

function entryFrom(container: Element, base: string): NewsEntry | null {
  const titleNode = container.querySelector(".newstitle a");
  const title = textOf(titleNode);
  if (title === "") {
    return null;
  }
  const comments = container.querySelector(".newslink a");
  const commentsLabel = textOf(comments);
  return {
    title,
    href: anchorHref(titleNode, base),
    date: textOf(container.querySelector(".newsdate")),
    paragraphs: newsParagraphs(container.querySelector(".newstext")),
    commentsLabel: commentsLabel === "" ? null : commentsLabel,
    commentsHref: anchorHref(comments ?? null, base),
  };
}

/** Parse `/news.php`: the status/changelog column and the announcement list. */
export function parseNews(doc: Document, url: string): NewsPage {
  const columns = doc.querySelectorAll("#nt td.nd");
  const side = columns[0] ?? null;
  const sections = side === null ? [] : [...side.querySelectorAll(".nwo")];
  const entries = [...doc.querySelectorAll("#nt .newstable")]
    .map((node) => entryFrom(node, url))
    .filter((entry): entry is NewsEntry => entry !== null);

  return {
    url,
    status: blockFrom(sections[0] ?? null, url),
    changelog: blockFrom(sections[1] ?? null, url),
    entries,
  };
}
