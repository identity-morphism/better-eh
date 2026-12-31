import { describe, expect, test } from "bun:test";

import { visibleChrome } from "../../src/views/viewer-chrome";
import type { ChromeState } from "../../src/views/viewer-chrome";

const state = (patch: Partial<ChromeState>): ChromeState => ({
  idle: false,
  pinned: false,
  reach: null,
  focused: null,
  ...patch,
});

describe("visibleChrome", () => {
  test("shows everything awake and nothing idle", () => {
    expect(visibleChrome(state({}))).toEqual(["top", "sides", "bottom"]);
    expect(visibleChrome(state({ idle: true }))).toEqual([]);
  });

  test("shows only what the pointer reached for", () => {
    expect(visibleChrome(state({ reach: ["sides"] }))).toEqual(["sides"]);
    expect(visibleChrome(state({ reach: [] }))).toEqual([]);
  });

  test("pinning overrides the reach", () => {
    expect(visibleChrome(state({ pinned: true, reach: [] }))).toEqual(["top", "sides", "bottom"]);
  });

  test("keeps the group with keyboard focus, awake or idle", () => {
    expect(visibleChrome(state({ reach: ["bottom"], focused: "top" }))).toEqual(["top", "bottom"]);
    expect(visibleChrome(state({ idle: true, focused: "sides" }))).toEqual(["sides"]);
  });
});
