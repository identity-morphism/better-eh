import { describe, expect, test } from "bun:test";

import { addedPreludes, largestRules } from "../../scripts/css-rules";

describe("largestRules", () => {
  test("reports innermost rules, largest first", () => {
    const css = `
      .small { color: red; }
      .big { --a: 1; --b: 2; --c: 3; }
    `;

    const rules = largestRules(css, 5);

    expect(rules.map((rule) => rule.prelude)).toEqual([".big", ".small"]);
    expect(rules[0]?.bytes).toBeGreaterThan(rules[1]?.bytes ?? 0);
  });

  test("descends into containers instead of reporting them whole", () => {
    // The real sheet nests utilities inside @layer, so a container's own size would hide them.
    const css = '@layer utilities { .one { a: 1; } } @property --x { syntax: "*"; }';

    expect(
      largestRules(css, 5)
        .map((rule) => rule.prelude)
        .sort(),
    ).toEqual([".one", "@property --x"]);
  });

  test("caps the list, and skips an unclosed rule and a stray brace", () => {
    const css = ".a { x: 1; } .b { x: 2; } .c { x: 3; } .d { x: 4; } } .dangling { x: 5;";

    expect(largestRules(css, 2)).toHaveLength(2);
    // Sizes include the whitespace before each rule, so the order among equals is not asserted.
    expect(
      largestRules(css, 10)
        .map((rule) => rule.prelude)
        .sort(),
    ).toEqual([".a", ".b", ".c", ".d"]);
  });
});

describe("largestRules structure detection", () => {
  test("ignores braces inside comments and strings", () => {
    const css = `
      /* a } closing brace in a comment */
      .real { content: "} not a brace"; color: red; }
      .next { color: blue; }
    `;

    expect(largestRules(css, 5).map((rule) => rule.prelude)).toEqual([".real", ".next"]);
  });
});

describe("addedPreludes", () => {
  test("names the rules a change added, however small", () => {
    const css = ".kept { a: 1; } .shadow { b: 2; } @property --tw-shadow { c: 3; }";

    expect(addedPreludes(css, [".kept"])).toEqual([".shadow", "@property --tw-shadow"]);
  });

  test("reports nothing when the baseline matches", () => {
    const css = ".a { x: 1; }";

    expect(addedPreludes(css, ["", "  ", ".a"])).toEqual([]);
  });
});
