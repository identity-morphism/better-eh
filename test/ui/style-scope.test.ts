import { describe, expect, test } from "bun:test";

/**
 * The viewer sheet (`src/style.css`) is injected unlayered, so it outranks every layered app rule
 * (see `docs/DEVELOPMENT.md`). Every selector in it must therefore stay viewer-scoped:
 * `#id`-rooted, `body.<class>`-rooted, `html:has(...)`, or a class carrying one of the documented
 * viewer prefixes (`reader-`, `hud-`, `img-error-`, `page-nav-`). DOM-free: both sheets are read as
 * text.
 */

const styleCss = await Bun.file(`${import.meta.dir}/../../src/style.css`).text();
const tailwindCss = await Bun.file(`${import.meta.dir}/../../src/tailwind.css`).text();

/** Split a selector list on top-level commas (never inside `()`, `[]` or a string). */
function splitSelectorList(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let bracket = 0;
  let quote: string | null = null;
  let current = "";
  for (const ch of list) {
    if (quote !== null) {
      current += ch;
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    } else if (ch === "[") {
      bracket += 1;
    } else if (ch === "]") {
      bracket -= 1;
    } else if (ch === "," && depth === 0 && bracket === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim() !== "") {
    parts.push(current.trim());
  }
  return parts;
}

/**
 * Every selector in a stylesheet, in order. Grouping at-rules (`@media` and friends) are entered,
 * `@keyframes` blocks are skipped (their `from`/`50%` steps are not selectors), and comments are
 * stripped first so commented-out braces cannot unbalance the walk.
 */
function selectorsOf(css: string): string[] {
  const text = css.replace(/\/\*.*?\*\//gs, "");
  const selectors: string[] = [];
  const stack: string[] = [];
  let prelude = "";
  let quote: string | null = null;
  for (const ch of text) {
    if (quote !== null) {
      prelude += ch;
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      prelude += ch;
    } else if (ch === "{") {
      const head = prelude.trim();
      prelude = "";
      if (head.startsWith("@") && !head.includes("keyframes")) {
        stack.push("group");
      } else if (head.includes("keyframes")) {
        stack.push("keyframes");
      } else {
        if (!stack.includes("keyframes") && head !== "") {
          selectors.push(...splitSelectorList(head));
        }
        stack.push("decl");
      }
    } else if (ch === "}") {
      stack.pop();
      prelude = "";
    } else if (ch === ";") {
      prelude = "";
    } else {
      prelude += ch;
    }
  }
  return selectors;
}

const VIEWER_CLASS_PREFIX = /^\.(?:reader-|hud-|img-error-|page-nav-)/u;

/** True when one selector is viewer-scoped under the DEVELOPMENT rule. */
function isViewerScoped(selector: string): boolean {
  return (
    /^#[\w-]/u.test(selector) ||
    /^body[.:[]/u.test(selector) ||
    /^html:has\(/u.test(selector) ||
    VIEWER_CLASS_PREFIX.test(selector)
  );
}

describe("viewer stylesheet scope", () => {
  test("every selector in src/style.css is viewer-scoped", () => {
    const selectors = selectorsOf(styleCss);
    // The walk must actually cover the sheet; an empty or truncated parse must not pass vacuously.
    expect(selectors.length).toBeGreaterThan(100);

    const violations = selectors.filter((selector) => !isViewerScoped(selector));
    expect(violations).toEqual([]);
  });

  test("src/tailwind.css imports stay in cascade order", () => {
    const imports = [...tailwindCss.matchAll(/@import\s+"([^"]+)"/gu)].map((match) => match[1]);
    expect(imports).toEqual([
      "tailwindcss",
      "./app.css",
      "./search.css",
      "./list.css",
      "./gallery.css",
      "./pager.css",
      "./favmenu.css",
      "./chrome.css",
      "./nav.css",
      "./settings.css",
      "./toplist.css",
      "./archive.css",
      "./torrents.css",
      "./favorites.css",
      "./gallery-actions.css",
      "./gallery-torrents.css",
      "./home.css",
      "./my-tags.css",
      "./news.css",
    ]);
  });
});
