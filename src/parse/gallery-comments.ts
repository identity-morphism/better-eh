/**
 * Gallery comment parsing: the body segment engine (text and link runs, bare-URL linking) and the
 * per-comment field collection. Split from `gallery.ts` so the append path, which needs only
 * thumbnails and paging, does not pull the comment machinery into its module graph.
 */

import type { CommentSegment, GalleryComment } from "../types";
import { anchorHref, cleanText, parseSignedNumber, textOf, walkText } from "./helpers";

/** Text with `<br>` preserved as newlines and runs of blank lines collapsed. */
function bodyText(node: Node | null): string {
  let text = "";
  walkText(node, {
    onText: (run) => {
      text += run;
    },
    onBreak: () => {
      text += "\n";
    },
  });
  return text;
}

const CRLF = /\r\n?/g;
const TRAILING_SPACE = /[ \t]+\n/g;
const EXTRA_BLANK_LINES = /\n{3,}/g;

const BARE_URL = /https?:\/\/[^\s<]+/g;
const URL_TRAILING_PUNCT = /[.,;:!?]$/;

/** Append text, merging into a trailing text segment so runs stay whole. */
function appendText(segments: CommentSegment[], text: string): void {
  if (text === "") {
    return;
  }
  const last = segments[segments.length - 1];
  if (last?.kind === "text") {
    last.text += text;
  } else {
    segments.push({ kind: "text", text });
  }
}

/** The URL a bare-address match really links, without the sentence punctuation glued to it. */
function bareUrlLength(url: string): number {
  let end = url.length;
  while (end > 0) {
    const tail = url.slice(0, end);
    const ch = tail[tail.length - 1];
    if (ch === undefined) {
      break;
    }
    if (URL_TRAILING_PUNCT.test(ch)) {
      end -= 1;
      continue;
    }
    if (ch === ")" || ch === "]") {
      const open = ch === ")" ? "(" : "[";
      let opens = 0;
      let closes = 0;
      for (const c of tail) {
        if (c === open) {
          opens += 1;
        } else if (c === ch) {
          closes += 1;
        }
      }
      if (closes > opens) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return end;
}

/** Append a text run, linking any bare http(s) address it carries. */
function appendTextRun(segments: CommentSegment[], text: string): void {
  let last = 0;
  BARE_URL.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BARE_URL.exec(text)) !== null) {
    const url = match[0];
    const length = bareUrlLength(url);
    if (length === 0) {
      continue;
    }
    const value = url.slice(0, length);
    appendText(segments, text.slice(last, match.index));
    segments.push({ kind: "link", text: value, href: value });
    last = match.index + length;
  }
  appendText(segments, text.slice(last));
}

/**
 * A comment body as text and link runs.
 *
 * Anchors the site rendered keep their href (only http(s) ones link; anything else degrades to its
 * text), `<br>` stays a newline, and a bare address in the words links the same way. Block markup
 * inside a comment flattens to its text, as the plain body always did.
 */
function bodySegments(node: Node | null, url: string): CommentSegment[] {
  const segments: CommentSegment[] = [];
  if (!node) {
    return segments;
  }
  walkText(node, {
    onText: (text) => appendTextRun(segments, text),
    onBreak: () => appendTextRun(segments, "\n"),
    onElement: (element) => {
      if (element.tagName !== "A") {
        return false;
      }
      const href = anchorHref(element, url);
      const text = cleanText(bodyText(element));
      if (
        href !== null &&
        text !== "" &&
        (href.startsWith("https://") || href.startsWith("http://"))
      ) {
        segments.push({ kind: "link", text, href });
      } else {
        appendTextRun(segments, text);
      }
      return true;
    },
  });
  return normalizeSegments(segments);
}

/** The plain body's line rules applied run by run, then the joins the trim opens are re-merged. */
function normalizeSegments(segments: CommentSegment[]): CommentSegment[] {
  const normalized = segments.map((segment): CommentSegment =>
    segment.kind === "text"
      ? {
          kind: "text",
          text: segment.text
            .replace(CRLF, "\n")
            .replace(TRAILING_SPACE, "\n")
            .replace(EXTRA_BLANK_LINES, "\n\n"),
        }
      : segment,
  );

  const first = normalized[0];
  if (first?.kind === "text") {
    first.text = first.text.replace(/^\s+/, "");
  }
  const last = normalized[normalized.length - 1];
  if (last?.kind === "text") {
    last.text = last.text.replace(/\s+$/, "");
  }

  const merged: CommentSegment[] = [];
  for (const segment of normalized) {
    if (segment.kind === "text") {
      appendText(merged, segment.text);
    } else {
      merged.push(segment);
    }
  }
  return merged;
}

const POSTED_AT = /Posted on\s+(.+?)\s+by:/i;
const EDIT_LABEL = /^edit$/iu;
const COMMENT_EDIT_ID = /^comment_edit_(\d+)$/;

interface CommentFields {
  id: number;
  body: Element | null;
  author: HTMLAnchorElement | null;
  posted: string;
  score: number | null;
  votes: string | null;
  uploader: boolean;
}

/**
 * The site prints Edit only on the signed-in author's comments, so its presence is the flag.
 *
 * Collection happens once for the document: a per-comment scan of anchors and buttons was the
 * dominant cost on galleries with many comments.
 */
function collectEditableComments(doc: Document, ids: Map<Element, number>): Set<string> {
  const editable = new Set<string>();
  const candidates = doc.querySelectorAll(
    "#cdiv a, #cdiv button, #cdiv [data-comment-edit], #cdiv [id^='comment_edit_']",
  );
  for (const node of candidates) {
    let id: number | undefined;
    for (let block = node.parentElement; block !== null; block = block.parentElement) {
      id = ids.get(block);
      if (id !== undefined) {
        break;
      }
    }
    if (id === undefined) {
      continue;
    }
    const key = String(id);

    if ((node.localName === "a" || node.localName === "button") && EDIT_LABEL.test(textOf(node))) {
      editable.add(key);
      continue;
    }

    const declared = node.getAttribute("data-comment-edit");
    if (declared !== null && declared === key) {
      editable.add(key);
    }
    if (COMMENT_EDIT_ID.exec(node.id)?.[1] === key) {
      editable.add(key);
    }
  }
  return editable;
}

export function parseComments(doc: Document, url: string): GalleryComment[] {
  const fields: CommentFields[] = [];
  const blockIds = new Map<Element, number>();

  for (const block of doc.querySelectorAll("#cdiv .c1")) {
    const body = block.querySelector(".c6[id^='comment_']");
    const idText = body?.id.startsWith("comment_") ? body.id.slice("comment_".length) : "";
    const id = Number.parseInt(idText, 10);
    if (!Number.isFinite(id)) {
      continue;
    }

    const header = block.querySelector(".c3");
    const postedText = textOf(header);
    fields.push({
      id,
      body,
      author: header?.querySelector<HTMLAnchorElement>("a[href*='/uploader/']") ?? null,
      posted: POSTED_AT.exec(postedText)?.[1] ?? postedText,
      score: parseSignedNumber(
        block.querySelector<HTMLElement>("[id^='comment_score_']")?.textContent,
      ),
      votes: textOf(block.querySelector<HTMLElement>("[id^='cvotes_']")) || null,
      uploader: block.querySelector(".c4 a[name='ulcomment']") !== null,
    });
    blockIds.set(block, id);
  }

  if (fields.length === 0) {
    return [];
  }

  const editable = collectEditableComments(doc, blockIds);
  return fields.map((comment): GalleryComment => {
    const segments = bodySegments(comment.body, url);
    // The plain body is the segments' text joined: one reading, so the edit box and the rendered
    // comment can never disagree about the words.
    const body = segments.map((segment) => segment.text).join("");
    return {
      id: comment.id,
      author: textOf(comment.author),
      authorHref: anchorHref(comment.author, url),
      posted: comment.posted,
      body,
      segments,
      score: comment.score,
      votes: comment.votes,
      uploader: comment.uploader,
      editable: editable.has(String(comment.id)),
    };
  });
}
