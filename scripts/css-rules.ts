/**
 * Structural reading of a compiled stylesheet: its innermost rules, largest first, and its rule
 * preludes as a stable list.
 *
 * A breached CSS ceiling used to fail with only a byte count, so finding the cause meant rebuilding
 * the committed tree and diffing the two sheets. The preludes are what `check:size` compares
 * against its committed baseline, which names the rules a change added, however small each one is.
 */

export interface CssRule {
  /** The rule's prelude: its selector, or its at-rule such as `@property --tw-shadow`. */
  prelude: string;
  /** Size of the rule, prelude and body together, in bytes. */
  bytes: number;
}

/** Collapse a prelude to one line so a baseline entry is comparable across formats. */
export function normalizePrelude(prelude: string): string {
  return prelude.replace(/\s+/gu, " ").trim();
}

/** Every innermost `prelude { ... }` block, in source order. */
function leafRules(css: string): CssRule[] {
  const rules: CssRule[] = [];
  const openedAt: number[] = [];
  const preludeAt: number[] = [];
  const hasChild: boolean[] = [];
  let preludeStart = 0;

  for (let index = 0; index < css.length; index += 1) {
    const char = css[index];
    // A brace inside a comment or a string is content, not structure.
    if (char === "/" && css[index + 1] === "*") {
      const end = css.indexOf("*/", index + 2);
      index = end === -1 ? css.length : end + 1;
      continue;
    }
    if (char === '"' || char === "'") {
      let cursor = index + 1;
      while (cursor < css.length && css[cursor] !== char) {
        cursor += css[cursor] === "\\" ? 2 : 1;
      }
      index = cursor;
      continue;
    }
    if (char === "{") {
      if (hasChild.length > 0) {
        hasChild[hasChild.length - 1] = true;
      }
      openedAt.push(index);
      preludeAt.push(preludeStart);
      hasChild.push(false);
      preludeStart = index + 1;
      continue;
    }
    if (char !== "}") {
      continue;
    }
    const opened = openedAt.pop();
    const prelude = preludeAt.pop();
    const nested = hasChild.pop();
    // Only innermost blocks: a container such as `@layer` reports its children, not itself.
    if (opened !== undefined && prelude !== undefined && nested === false) {
      const selector = css
        .slice(prelude, opened)
        .replace(/\/\*[\s\S]*?\*\//gu, "")
        .trim();
      rules.push({ prelude: selector, bytes: index - prelude + 1 });
    }
    preludeStart = index + 1;
  }

  return rules;
}

/** The biggest rules, largest first, at most `limit` of them. */
export function largestRules(css: string, limit: number): CssRule[] {
  return leafRules(css)
    .sort((left, right) => right.bytes - left.bytes)
    .slice(0, limit);
}

/** Every rule prelude, normalized, sorted and deduplicated: one baseline entry per line. */
export function rulePreludes(css: string): string[] {
  const seen = new Set<string>();
  for (const rule of leafRules(css)) {
    seen.add(normalizePrelude(rule.prelude));
  }
  return [...seen].filter((prelude) => prelude !== "").sort();
}

/** The preludes this sheet carries that the baseline does not: what a change added to the CSS. */
export function addedPreludes(css: string, baseline: readonly string[]): string[] {
  const known = new Set(baseline.map((line) => line.trim()).filter((line) => line !== ""));
  return rulePreludes(css).filter((prelude) => !known.has(prelude));
}
