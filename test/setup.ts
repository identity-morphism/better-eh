import { beforeEach } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { resetLibraryCache } from "../src/data/library";
import { resetGalleryAnchor } from "../src/gallery-anchor";
import type { StorageAdapter } from "../src/store";
import { resetFavoriteMarks } from "../src/ui/favorite-state";

/**
 * `src/ui/styles.ts` imports Tailwind's generated sheet with a text import, and the app shell pulls
 * that in at module load. The sheet is a build artifact under `.cache/`, so a fresh checkout would
 * fail before the suite runs; an empty sheet keeps the boot tests independent of a build.
 */
const generatedSheet = new URL("../.cache/app.css", import.meta.url);
if (!existsSync(generatedSheet)) {
  mkdirSync(dirname(generatedSheet.pathname), { recursive: true });
  writeFileSync(generatedSheet, "");
}

beforeEach(resetFavoriteMarks);
beforeEach(resetLibraryCache);
beforeEach(resetGalleryAnchor);

/** The GM shim's backing map, cleared before every test. */
export const gmValues = new Map<string, unknown>();

/** Deleted keys recorded by the installed GM shim, cleared before every test. */
export const gmDeletedKeys: string[] = [];

beforeEach(() => {
  gmValues.clear();
  gmDeletedKeys.length = 0;
});

const globals = globalThis as unknown as {
  GM_getValue: (key: string, fallback?: unknown) => unknown;
  GM_setValue: (key: string, value: unknown) => void;
  GM_deleteValue: (key: string) => void;
};

globals.GM_getValue = (key, fallback) => (gmValues.has(key) ? gmValues.get(key) : fallback);
globals.GM_setValue = (key, value) => {
  gmValues.set(key, value);
};
globals.GM_deleteValue = (key) => {
  gmDeletedKeys.push(key);
  gmValues.delete(key);
};

export function storedValue(key: string): unknown {
  return gmValues.get(key);
}

export interface TestStorage extends StorageAdapter {
  readonly values: Map<string, unknown>;
  /** Simulate another tab writing `key`: store the raw value and notify watchers. */
  emitExternal(key: string, value: unknown): void;
}

/** An in-memory adapter with its own map, so tests never depend on global GM ordering. */
export function testStorage(seed: Record<string, unknown> = {}): TestStorage {
  const values = new Map(Object.entries(seed));
  const watchers = new Map<string, Set<(value: unknown) => void>>();
  return {
    values,
    read(key) {
      return values.get(key);
    },
    write(key, value) {
      values.set(key, value);
    },
    remove(key) {
      values.delete(key);
    },
    watch(key, listener) {
      let set = watchers.get(key);
      if (set === undefined) {
        set = new Set();
        watchers.set(key, set);
      }
      set.add(listener);
    },
    emitExternal(key, value) {
      values.set(key, value);
      for (const listener of [...(watchers.get(key) ?? [])]) {
        listener(value);
      }
    },
  };
}
