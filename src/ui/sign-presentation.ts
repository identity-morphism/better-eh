/**
 * How one search sign reads on every search surface: the chip's glyph and class, the word in its
 * accessible name, and the action-menu label that switches a term to it.
 *
 * The chip row and the gallery tag menu present the same three choices, so the wording lives here
 * once instead of drifting between the two call sites. The sign type itself stays in the grammar
 * module (`tags/model`); this table is presentation, so it lives with the UI.
 */

import type { SearchTerm, TagSign } from "../tags/model";

export interface SignPresentation {
  readonly glyph: string;
  /** One-word accessible state ("included"). */
  readonly state: string;
  readonly chipClass: string;
  readonly action: string;
  /**
   * Phrase appended after the tag name in a tooltip and accessible name (for example, "in the
   * search").
   */
  readonly searchState: string;
}

export const SIGN_PRESENTATION: Readonly<Record<TagSign, SignPresentation>> = Object.freeze({
  "": {
    glyph: "+",
    state: "included",
    chipClass: "term-chip",
    action: "Include in search",
    searchState: "in the search",
  },
  "-": {
    glyph: "−",
    state: "excluded",
    chipClass: "term-chip is-excluded",
    action: "Exclude from search",
    searchState: "excluded from the search",
  },
  "~": {
    glyph: "~",
    state: "optional",
    chipClass: "term-chip is-or",
    action: "Make optional (OR)",
    searchState: "optional (OR) in the search",
  },
});

/** The phrase that says how a term is applied, e.g. "in the search". */
export function termState(term: SearchTerm): string {
  return SIGN_PRESENTATION[term.sign].searchState;
}

/** The same phrase sentence-cased for the start of a tooltip. */
export function termStateLabel(term: SearchTerm): string {
  const state = termState(term);
  return `${state.charAt(0).toUpperCase()}${state.slice(1)}`;
}
