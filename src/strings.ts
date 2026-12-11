/** String primitives shared by the data, parse and tag layers. */

/**
 * Text already in canonical form: no leading/trailing whitespace, no whitespace runs, and only
 * plain spaces between words. Anything else (`\t`, non-breaking spaces, newlines) goes to the
 * collapsing path.
 */
const ALREADY_COLLAPSED = /^\S(?: \S)*$/u;

/** Parse a page-number field: a whole page number, or null for anything else. */
export function parsePageInput(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/u.test(trimmed)) {
    return null;
  }
  const value = Number.parseInt(trimmed, 10);
  return Number.isFinite(value) ? value : null;
}

/** Collapse every run of whitespace to one space and trim the ends. */
export function collapseWhitespace(value: string): string {
  if (ALREADY_COLLAPSED.test(value)) {
    return value;
  }
  return value.replace(/\s+/gu, " ").trim();
}
