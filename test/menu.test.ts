import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { DEFAULT_SETTINGS, getSettings, updateSettings } from "../src/settings";
import type { BooleanKey } from "../src/settings-schema";
import { flushMicrotasks } from "./ui/async";

interface MenuGlobals {
  GM_registerMenuCommand?: ((caption: string, command: () => void) => void) | undefined;
}

const globals = globalThis as unknown as MenuGlobals;
const originalConfirm = (globalThis as unknown as Record<string, unknown>).confirm;

const clearCalls: string[] = [];
const countsLoads: boolean[] = [];
const indexLoads: boolean[] = [];
const toasts: string[] = [];
let countsFailure: Error | null = null;
let indexFailure: Error | null = null;

// The menu's tag-refresh commands talk to the dataset loaders; mock those boundaries so the
// command wiring, force flag and toast are observable without a network or a store.
void mock.module("../src/tags/counts", () => ({
  clearTagCountsCache: () => {
    clearCalls.push("counts");
  },
  loadTagCounts: (force?: boolean) => {
    countsLoads.push(force === true);
    return countsFailure === null ? Promise.resolve() : Promise.reject(countsFailure);
  },
}));

void mock.module("../src/tags/db", () => ({
  clearTagIndexCache: () => {
    clearCalls.push("index");
  },
  loadTagIndex: (force?: boolean) => {
    indexLoads.push(force === true);
    return indexFailure === null ? Promise.resolve() : Promise.reject(indexFailure);
  },
}));

void mock.module("../src/ui/toast", () => ({
  showToast: (text: string) => {
    toasts.push(text);
  },
}));

// The loader and toast mocks must be registered before menu evaluates its static imports.
const { registerMenuCommands } = await import("../src/menu");

interface ToggleCase {
  caption: string;
  key: BooleanKey;
  toast: (enabled: boolean) => string;
}

const TOGGLES: readonly ToggleCase[] = [
  {
    caption: "Toggle fit-height / natural-width",
    key: "fitHeight",
    toast: (enabled) => `Default mode: ${enabled ? "fit-height" : "natural-width"}`,
  },
  {
    caption: "Toggle debug mode",
    key: "debug",
    toast: (enabled) => `Debug mode ${enabled ? "enabled" : "disabled"}`,
  },
  {
    caption: "Toggle infinite scroll (feed)",
    key: "listInfiniteScroll",
    toast: (enabled) => `Feed infinite scroll ${enabled ? "enabled" : "disabled"}`,
  },
  {
    caption: "Toggle infinite scroll (gallery)",
    key: "galleryInfiniteScroll",
    toast: (enabled) => `Gallery infinite scroll ${enabled ? "enabled" : "disabled"}`,
  },
  {
    caption: "Toggle tag suggestions",
    key: "tagSuggestions",
    toast: (enabled) => `Tag suggestions ${enabled ? "enabled" : "disabled"}`,
  },
];

beforeEach(() => {
  updateSettings({ ...DEFAULT_SETTINGS });
  globals.GM_registerMenuCommand = undefined;
  clearCalls.length = 0;
  countsLoads.length = 0;
  indexLoads.length = 0;
  toasts.length = 0;
  countsFailure = null;
  indexFailure = null;
});

afterEach(() => {
  globals.GM_registerMenuCommand = undefined;
  (globalThis as unknown as Record<string, unknown>).confirm = originalConfirm;
});

function registerCommands(): Map<string, () => void> {
  const commands = new Map<string, () => void>();
  globals.GM_registerMenuCommand = (caption, run) => {
    commands.set(caption, run);
  };
  registerMenuCommands();
  return commands;
}

function command(commands: ReadonlyMap<string, () => void>, caption: string): () => void {
  const run = commands.get(caption);
  if (run === undefined) {
    throw new Error(`missing menu command: ${caption}`);
  }
  return run;
}

test("registration is a no-op when the manager has no menu API", () => {
  const before = getSettings();

  expect(() => registerMenuCommands()).not.toThrow();
  expect(getSettings()).toBe(before);
});

test("every toggle flips its own persisted setting and announces the new value", () => {
  const commands = registerCommands();
  expect(commands.size).toBe(TOGGLES.length + 4);

  for (const { caption, key, toast } of TOGGLES) {
    const before = getSettings()[key];
    command(commands, caption)();
    expect(getSettings()[key]).toBe(!before);
    expect(toasts.at(-1)).toBe(toast(!before));
  }
});

test("the keymap reset prompt can be declined or confirmed", () => {
  const commands = registerCommands();
  updateSettings({ keymap: { ...DEFAULT_SETTINGS.keymap, next: ["x"] } });
  let prompt = "";
  (globalThis as unknown as Record<string, unknown>).confirm = (message?: string) => {
    prompt = message ?? "";
    return false;
  };

  command(commands, "Reset keymap to defaults")();
  expect(prompt).toContain("Reset all keys to defaults?");
  expect(prompt).toContain("Next page: D/ARROWRIGHT");
  expect(getSettings().keymap.next).toEqual(["X"]);

  (globalThis as unknown as Record<string, unknown>).confirm = () => true;
  command(commands, "Reset keymap to defaults")();
  expect(getSettings().keymap).toEqual(DEFAULT_SETTINGS.keymap);
  expect(toasts.at(-1)).toBe("Keymap reset to defaults");
});

describe("tag data commands", () => {
  test("refresh forces both datasets after clearing their caches", async () => {
    const commands = registerCommands();

    command(commands, "Refresh tag data now")();
    await flushMicrotasks(6);

    expect(clearCalls).toEqual(["index", "counts"]);
    expect(countsLoads).toEqual([true]);
    expect(indexLoads).toEqual([true]);
    expect(toasts.at(-1)).toBe("Tag data refreshed");
  });

  test("a failed refresh reports the loader's own message once", async () => {
    const commands = registerCommands();
    countsFailure = new Error("offline");

    command(commands, "Refresh tag data now")();
    await flushMicrotasks(6);

    expect(countsLoads).toEqual([true]);
    expect(indexLoads).toEqual([]);
    expect(toasts).toEqual(["offline"]);
  });

  test("clearing cached tag data drops both datasets without refetching", () => {
    const commands = registerCommands();

    command(commands, "Clear cached tag data")();

    expect(clearCalls).toEqual(["index", "counts"]);
    expect(countsLoads).toEqual([]);
    expect(indexLoads).toEqual([]);
    expect(toasts.at(-1)).toBe("Cached tag data cleared");
  });
});
