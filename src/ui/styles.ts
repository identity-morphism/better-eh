import appStyles from "../../.cache/app.css" with { type: "text" };
import viewerStyles from "../style.css" with { type: "text" };

/** Marks the manager-injected sheet so the shell can tell it from the site's own styles. */
const APP_STYLE_ATTRIBUTE = "data-better-eh";

/** Fallback marker for managers whose `GM_addStyle` returns no element to mark. */
const APP_STYLE_SENTINEL = "/* better-eh-style */";

let injected = false;

/**
 * Inject both stylesheets once per document, as two sheets: the app CSS first, the viewer CSS
 * second.
 *
 * The order does not decide precedence — the cascade layers do. Every rule in `.cache/app.css` sits
 * in a Tailwind layer (`theme`, `base`, `components`, `utilities`), while `src/style.css` is
 * injected unlayered, and an unlayered declaration beats every layered one no matter how specific
 * the layered selector is. The reader sheet relies on that: it has to win over the app's own
 * components and utilities, and it must stay free of the pipeline that would put it into a layer.
 * It is not immune to the site's unlayered sheet, which wins specificity ties and, being parsed
 * later, order ties — which is why its rules are ID-rooted or scoped to a viewer body class. Both
 * sheets carry the attribute and the sentinel, so the shell's sweep spares either one however the
 * manager inserted it.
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
  // despite the type, so the sentinel in each text lets the shell identify both sheets either way.
  const addStyle = (globalThis as unknown as GreasemonkeyStyle).GM_addStyle;
  if (addStyle !== undefined) {
    markInjected(addStyle(APP_STYLE_SENTINEL + appStyles));
    markInjected(addStyle(APP_STYLE_SENTINEL + viewerStyles));
    return;
  }

  // A manager can grant storage without the style API. Append both sheets ourselves, in the same
  // order, and mark them, so the shell's site-stylesheet sweep leaves them in place.
  for (const css of [appStyles, viewerStyles]) {
    const style = document.createElement("style");
    style.setAttribute(APP_STYLE_ATTRIBUTE, "");
    style.textContent = APP_STYLE_SENTINEL + css;
    appendStyle(document.head, style);
  }
}

/** True for the sheet `injectStyles` added, so a native-stylesheet sweep leaves it in place. */
export function isAppStyle(node: Element): boolean {
  return (
    node.getAttribute(APP_STYLE_ATTRIBUTE) !== null || node.textContent.includes(APP_STYLE_SENTINEL)
  );
}
