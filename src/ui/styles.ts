import appStyles from "../../.cache/app.css" with { type: "text" };

/** Marks the manager-injected sheet so the shell can tell it from the site's own styles. */
const APP_STYLE_ATTRIBUTE = "data-better-eh";

/** Fallback marker for managers whose `GM_addStyle` returns no element to mark. */
const APP_STYLE_SENTINEL = "/* better-eh-style */";

let injected = false;

/**
 * Inject the one compiled stylesheet once per document.
 *
 * The bundle is a single Tailwind output in which the reader sheet (`src/style.css`) sits in the
 * final `reader` layer, so reader rules outrank app components and utilities by layer order — no
 * second, unlayered sheet is needed to win that contest. The sentinel and attribute let the shell's
 * site-stylesheet sweep spare the sheet however the manager inserted it.
 */
interface GreasemonkeyStyle {
  GM_addStyle?: (css: string) => unknown;
}

/** Mark the manager's returned node when it gave us an element to mark. */
function markInjected(node: unknown): void {
  if (node instanceof Element) {
    node.setAttribute(APP_STYLE_ATTRIBUTE, "");
  }
}

/** Append the fallback sheet; `head` is null while the parser is still building it. */
function appendStyle(head: Element | null, style: HTMLStyleElement): void {
  (head ?? document.documentElement).append(style);
}

export function injectStyles(): void {
  if (injected) {
    return;
  }
  injected = true;
  // Tampermonkey and Violentmonkey return the inserted element; other managers return nothing
  // despite the type, so the sentinel in the text lets the shell identify the sheet either way.
  const addStyle = (globalThis as unknown as GreasemonkeyStyle).GM_addStyle;
  if (addStyle !== undefined) {
    markInjected(addStyle(APP_STYLE_SENTINEL + appStyles));
    return;
  }

  // A manager can grant storage without the style API. Append the sheet ourselves and mark it,
  // so the shell's site-stylesheet sweep leaves it in place.
  const style = document.createElement("style");
  style.setAttribute(APP_STYLE_ATTRIBUTE, "");
  style.textContent = APP_STYLE_SENTINEL + appStyles;
  appendStyle(document.head, style);
}

/** True for the sheet `injectStyles` added, so a native-stylesheet sweep leaves it in place. */
export function isAppStyle(node: Element): boolean {
  return (
    node.getAttribute(APP_STYLE_ATTRIBUTE) !== null || node.textContent.includes(APP_STYLE_SENTINEL)
  );
}
