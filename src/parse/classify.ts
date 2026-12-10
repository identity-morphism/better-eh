import { collapseWhitespace } from "../strings";
import { cleanText } from "./helpers";

/** Markers every real owned page carries; a wall/404 page has none of them. */
const PAGE_CONTENT_SELECTOR =
  "#gn, #gdt, #gdd, #i1, #i2, #i3, #profile_form, #usertags_outer, #torrentinfo, .itg";

function hasPageContent(doc: Document): boolean {
  return doc.querySelector(PAGE_CONTENT_SELECTOR) !== null;
}

/**
 * True when the parsed document is the site's login wall.
 *
 * The title fallback is only safe when the page has no real content: gallery titles are
 * uploader-controlled, so a gallery named "Sad Panda" must not be mistaken for the wall.
 */
export function isLoginPage(doc: Document): boolean {
  if (doc.querySelector("#sadpanda") !== null) {
    return true;
  }
  return !hasPageContent(doc) && /sad panda/i.test(doc.title);
}

/** Title suffix the site appends after the page name. */
const SITE_SUFFIX = /\s*[-–—|]\s*(?:e-hentai|exhentai)(?:\.org)?(?:\s+galleries)?\s*$/i;

const NOT_FOUND_HEADINGS: Record<string, true> = {
  "not found": true,
  "not available": true,
  "gallery not available": true,
};

/** Collapse whitespace and drop the site suffix so both title and heading compare as page names. */
function normalizeHeading(text: string): string {
  return collapseWhitespace(text.replace(SITE_SUFFIX, "")).toLowerCase();
}

/** A 404 can also arrive as a bare sentence with no heading at all. */
const NOT_FOUND_TEXT = /^(?:gallery not found|gallery not available|page not found|not found)\b/i;

/**
 * True when the parsed document is the host's own 404 page.
 *
 * The site answers with three different shapes: an HTML page titled "404" or "Not Found", a
 * "Gallery Not Available" page, and — for a gallery it never had — a ~170-byte plain-text body
 * ("Gallery not found. If you just added this gallery…"). A route that owns a path can be handed
 * any of them on initial load instead of an HTTP error.
 */
export function isNotFoundPage(doc: Document): boolean {
  // A real page whose uploader-chosen title happens to be "Not Found" or "404" still carries the
  // gallery/listing markers; only the host's own empty 404 shell lacks them.
  if (hasPageContent(doc)) {
    return false;
  }
  const title = normalizeHeading(doc.title);
  const heading = normalizeHeading(doc.querySelector("h1")?.textContent ?? "");
  const body = cleanText(doc.body.textContent);
  const bare = body.length > 0 && body.length < 800 && NOT_FOUND_TEXT.test(body);
  return (
    [title, heading].some((text) => /^404\b/.test(text) || NOT_FOUND_HEADINGS[text] === true) ||
    bare
  );
}
