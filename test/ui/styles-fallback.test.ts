import { expect, test } from "bun:test";

import { injectStyles, isAppStyle } from "../../src/ui/styles";
import { installDom } from "./dom";

interface StyleGlobals {
  GM_addStyle?: ((css: string) => unknown) | undefined;
}

test("appends and marks the one compiled sheet when the manager has no style API", () => {
  installDom();
  (globalThis as unknown as StyleGlobals).GM_addStyle = undefined;

  injectStyles();

  const styles = document.querySelectorAll("style[data-better-eh]");
  expect(styles).toHaveLength(1);
  const style = styles[0];
  expect(style?.textContent).toContain("/* better-eh-style */");
  expect(style?.textContent).toContain("@layer");
  // The reader sheet compiles into the same bundle, in its final layer.
  expect(style?.textContent).toContain("#reader");
  expect(style && isAppStyle(style)).toBe(true);
});
