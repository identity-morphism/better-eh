import { collapseWhitespace } from "../strings";
import type { CategoryRef } from "../types";
import { categoryFromClass } from "./query";
import { safeUrl } from "./url";

const CATEGORY_CLASS = /^ct[0-9a-z]+$/;

/**
 * Lines the site prints when a listing legitimately has no rows.
 *
 * A no-hits listing drops `.searchtext` altogether and prints this in a bare paragraph, so both the
 * parser and the post-parse check read it from the paragraph's whole text.
 */
export const EMPTY_LIST = /no hits|no galleries|found 0|no results/i;

/** Lines a torrent index prints when it has no rows. */
export const EMPTY_TORRENTS = /no torrents|no results|showing 0\s*-\s*0/i;

/**
 * Whether a checkbox or radio is checked.
 *
 * The test DOM (linkedom) has no live `checked` property, so the attribute is the fallback; in a
 * real DOM the live property wins.
 */
export function isChecked(input: HTMLInputElement | null): boolean {
  if (!input) {
    return false;
  }
  const live: unknown = input.checked;
  return typeof live === "boolean" ? live : input.hasAttribute("checked");
}

export function cleanText(value: string | null | undefined): string {
  return collapseWhitespace(value ?? "");
}

/** Cleaned text of a node, or empty when the node is missing. */
export function textOf(node: Element | null | undefined): string {
  return cleanText(node?.textContent);
}

/** Page total carried by a site `N / M` counter, or null when it carries none. */
export function parseCounterTotal(counterText: string): number | null {
  const match = /\/\s*([\d,]+)\s*$/.exec(counterText);
  if (match?.[1] === undefined) {
    return null;
  }
  const total = Number.parseInt(match[1].replaceAll(",", ""), 10);
  return Number.isFinite(total) && total > 0 ? total : null;
}

/** Cells of a table row; linkedom rows have no `cells`, so children keep the same order. */
export function rowCells(row: Element): Element[] {
  const withCells = row as unknown as { cells?: HTMLCollection };
  return [...(withCells.cells ?? row.children)];
}

/** The `TD` cells of a table row, in document order. */
export function tdCells(row: Element): Element[] {
  return rowCells(row).filter((cell) => cell.tagName === "TD");
}

/** The pixel size an element's inline `width`/`height` pins, or null when either is not positive. */
export function sizeFromStyle(node: Element | null): { width: number; height: number } | null {
  if (!node || !("style" in node)) {
    return null;
  }
  const { width, height } = (node as HTMLElement).style;
  const parsed = { width: Number.parseFloat(width), height: Number.parseFloat(height) };
  return parsed.width > 0 && parsed.height > 0 ? parsed : null;
}

const scriptValueCaches = new WeakMap<Document, Map<string, Map<string, string | null>>>();

/**
 * Inline-script assignments for `names`, scanned once per document and cached.
 *
 * A single alternation scan keeps document order: the first match for a name wins. Scripts with a
 * `src` attribute are not inline configuration and are skipped.
 */
export function scriptValues(
  doc: Document,
  names: readonly string[],
): ReadonlyMap<string, string | null> {
  const cacheKey = names.join(",");
  let byNames = scriptValueCaches.get(doc);
  if (byNames === undefined) {
    byNames = new Map();
    scriptValueCaches.set(doc, byNames);
  }
  const cached = byNames.get(cacheKey);
  if (cached) {
    return cached;
  }

  const values = new Map<string, string | null>();
  for (const name of names) {
    values.set(name, null);
  }
  const pattern = new RegExp(
    `(?:^|[;\\s])(${names.join("|")})\\s*=\\s*(?:"((?:\\\\.|[^"\\\\])*)"|'([^']*)'|(-?\\d+(?:\\.\\d+)?))`,
    "gm",
  );
  for (const script of doc.querySelectorAll("script")) {
    if (script.getAttribute("src") !== null) {
      continue;
    }
    const text = script.textContent;
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const name = match[1];
      if (name === undefined || values.get(name) !== null) {
        continue;
      }
      const rawDouble = match[2];
      const value =
        rawDouble === undefined ? (match[3] ?? match[4]) : decodeScriptString(rawDouble);
      if (value !== undefined) {
        values.set(name, value);
      }
    }
  }

  byNames.set(cacheKey, values);
  return values;
}

/** JSON-unescape one double-quoted script literal's contents; the raw text when it is not JSON. */
function decodeScriptString(raw: string): string {
  try {
    const value: unknown = JSON.parse(`"${raw}"`);
    return typeof value === "string" ? value : raw;
  } catch {
    return raw;
  }
}

const API_CREDENTIAL_NAMES = ["api_url", "apiuid", "apikey"] as const;

/** Inline-script credentials every mutation API expects. */
export interface ApiCredentials {
  apiUrl: string;
  apiUid: string;
  apiKey: string;
}

/**
 * Parse the inline API credentials pages use for ratings, tag votes and user-tag edits.
 *
 * The site writes these into a `var` block; return null when any piece is missing.
 */
export function parseApiCredentials(doc: Document): ApiCredentials | null {
  const values = scriptValues(doc, API_CREDENTIAL_NAMES);
  const apiUrl = values.get("api_url") ?? null;
  const apiUid = values.get("apiuid") ?? null;
  const apiKey = values.get("apikey") ?? null;
  if (!apiUrl || !apiUid || !apiKey) {
    return null;
  }
  return { apiUrl, apiUid, apiKey };
}

export interface WalkTextHandlers {
  onText(text: string): void;
  onBreak(): void;
  /** Fired around each block element when `blockTags` names it. */
  onBlock?(phase: "enter" | "exit", element: Element): void;
  /**
   * Intercept one element before descent; return true when the handler consumed it (its children
   * are not walked). Lets comment bodies keep anchors as links instead of text.
   */
  onElement?(element: Element): boolean;
}

/**
 * Walk a node's text in document order: text runs, `<br>` breaks, and optional block boundaries.
 *
 * The gallery body walk and the news paragraph walk differ only in these handlers, so they share
 * this one traversal instead of keeping two stack machines.
 */
export function walkText(
  node: Node | null,
  handlers: WalkTextHandlers,
  blockTags?: ReadonlySet<string>,
): void {
  if (node === null) {
    return;
  }
  type Frame = { kind: "enter"; current: Node } | { kind: "exit"; element: Element };
  const stack: Frame[] = [{ kind: "enter", current: node }];
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined) {
      continue;
    }
    if (frame.kind === "exit") {
      handlers.onBlock?.("exit", frame.element);
      continue;
    }
    const current = frame.current;
    if (current.nodeType === 3) {
      handlers.onText(current.textContent ?? "");
      continue;
    }
    if (current.nodeType !== 1) {
      continue;
    }
    const element = current as Element;
    if (element.tagName === "BR") {
      handlers.onBreak();
      continue;
    }
    if (handlers.onElement?.(element) === true) {
      continue;
    }
    const isBlock = blockTags?.has(element.tagName) === true;
    if (isBlock) {
      handlers.onBlock?.("enter", element);
      stack.push({ kind: "exit", element });
    }
    const children = current.childNodes;
    for (let index = children.length - 1; index >= 0; index--) {
      const child = children[index];
      if (child !== undefined) {
        stack.push({ kind: "enter", current: child });
      }
    }
  }
}

/**
 * Labelled values from cells that hold `Label: value` text, keyed by the label as written. The
 * first cell for a label wins.
 */
export function colonFieldMap(container: Element): Map<string, string> {
  const fields = new Map<string, string>();
  for (const cell of container.querySelectorAll("td")) {
    const text = textOf(cell);
    const colon = text.indexOf(":");
    if (colon <= 0 || fields.has(text.slice(0, colon))) {
      continue;
    }
    fields.set(text.slice(0, colon), cleanText(text.slice(colon + 1)));
  }
  return fields;
}

/** Labelled values from paired label/value cells, keyed by the lower-cased label. */
export function pairedFieldMap(table: Element): Map<string, string> {
  const fields = new Map<string, string>();
  for (const row of table.querySelectorAll("tr")) {
    const cells = tdCells(row);
    for (let index = 0; index + 1 < cells.length; index += 2) {
      const label = textOf(cells[index]).toLowerCase();
      if (label !== "") {
        fields.set(label, cleanText(cells[index + 1]?.textContent));
      }
    }
  }
  return fields;
}

/** Read the strong value after a label, falling back to the label's own inline text. */
export function labelledText(container: Element, label: string): string {
  for (const node of container.querySelectorAll("div, p")) {
    const text = textOf(node);
    if (!text.startsWith(label)) {
      continue;
    }
    const strong = node.querySelector("strong");
    return textOf(strong) || cleanText(text.slice(label.length));
  }
  return "";
}

/** Input types that never carry a setting of their own. */
export const SKIPPED_INPUT_TYPES: ReadonlySet<string> = new Set([
  "submit",
  "button",
  "reset",
  "image",
  "file",
]);

/** Lower-cased `type` of an input, defaulting to `text` like the DOM does. */
export function inputTypeOf(input: HTMLInputElement): string {
  return (input.getAttribute("type") ?? "text").toLowerCase();
}

/** Named form controls under `root`, in document order. */
export function namedControls(root: Element): Element[] {
  return [...root.querySelectorAll("input[name], select[name], textarea[name]")].filter(
    (control) => (control.getAttribute("name")?.trim() ?? "") !== "",
  );
}

export interface FormBodyField {
  name: string;
  /**
   * How the body builder treats the control: radio groups post once, unchecked-value boxes post
   * nothing.
   */
  kind: "radio" | "checkbox" | "value";
  value: string;
}

/**
 * Rebuild a form POST body from parsed fields, in document order.
 *
 * An override replaces the parsed value. A radio group posts once; a checkbox posts only when its
 * value is non-empty. With `appendUnseenOverrides`, override entries the parser never saw (a new
 * site field) still post, so an action the user chose is never dropped.
 */
export function buildFormBody(
  fields: readonly FormBodyField[],
  overrides: ReadonlyMap<string, string>,
  options: {
    appendUnseenOverrides?: boolean;
    trailing?: ReadonlyArray<readonly [string, string]>;
  } = {},
): URLSearchParams {
  const body = new URLSearchParams();
  const emitted = new Set<string>();
  const emittedRadios = new Set<string>();

  for (const field of fields) {
    emitted.add(field.name);
    if (field.kind === "radio") {
      if (emittedRadios.has(field.name)) {
        continue;
      }
      emittedRadios.add(field.name);
    }
    const value = overrides.get(field.name) ?? field.value;
    if (field.kind === "checkbox" && value === "") {
      continue;
    }
    body.append(field.name, value);
  }

  if (options.appendUnseenOverrides === true) {
    for (const [name, value] of overrides) {
      if (!emitted.has(name)) {
        body.append(name, value);
      }
    }
  }
  for (const [name, value] of options.trailing ?? []) {
    body.append(name, value);
  }
  return body;
}

/** The first integer-like run matched by `pattern`, with thousands separators removed. */
function parseIntMatch(value: string | null | undefined, pattern: RegExp): number | null {
  const digits = pattern.exec(value ?? "")?.[1];
  if (digits === undefined) {
    return null;
  }
  const parsed = Number.parseInt(digits.replace(/,/g, ""), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/** First unsigned number in the text, e.g. `1,234 images` → 1234. */
export function parseNumber(value: string | null | undefined): number | null {
  return parseIntMatch(value, /([\d,]+)/);
}

/** First signed number in the text, e.g. a comment score of `+78` or `-4`. */
export function parseSignedNumber(value: string | null | undefined): number | null {
  return parseIntMatch(value, /^\s*([+-]?\d[\d,]*)/);
}

/**
 * Absolute URL for an anchor's `href`, resolved against the page URL, or null.
 *
 * Only http(s) addresses survive: a `javascript:` or `data:` href resolves fine as a URL but can
 * never be a page the app opens, so it reads as missing instead.
 */
export function anchorHref(anchor: Element | null, base: string | URL): string | null {
  const href = anchor?.getAttribute("href");
  if (href === null || href === undefined) {
    return null;
  }
  const resolved = safeUrl(href, base);
  if (resolved === null || (resolved.protocol !== "http:" && resolved.protocol !== "https:")) {
    return null;
  }
  return resolved.href;
}

/** Category name and class from a gallery or list category node. */
export function categoryFromNode(node: Element | null): CategoryRef | null {
  if (!node) {
    return null;
  }
  const cls = [...node.classList].find((name) => CATEGORY_CLASS.test(name));
  if (!cls) {
    return null;
  }
  const category = categoryFromClass(cls);
  if (!category) {
    return null;
  }
  const name = textOf(node);
  return name === "" ? category : { ...category, name };
}
