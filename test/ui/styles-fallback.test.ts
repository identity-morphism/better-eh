import { expect, test } from "bun:test";

import { injectStyles, isAppStyle } from "../../src/ui/styles";
import { installDom } from "./dom";

interface StyleGlobals {
  GM_addStyle?: (css: string) => unknown;
}

test("appends and marks both sheets when the manager has no style API", () => {
  installDom();
  (globalThis as unknown as StyleGlobals).GM_addStyle = undefined;

  injectStyles();

  const styles = document.querySelectorAll("style[data-better-eh]");
  expect(styles).toHaveLength(2);
  for (const style of styles) {
    expect(style.textContent).toContain("/* better-eh-style */");
    expect(isAppStyle(style)).toBe(true);
  }
  // App CSS first (layered bundle), viewer CSS second (the unlayered reader sheet).
  expect(styles[0]?.textContent).toContain("@layer");
  expect(styles[1]?.textContent).toContain("#reader");
});
