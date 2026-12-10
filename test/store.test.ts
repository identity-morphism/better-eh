import { afterAll, afterEach, describe, expect, test } from "bun:test";

import { createStore, gmStorage, onStorageFailure, sessionStorageAdapter } from "../src/store";
import type { StorageAdapter, Store } from "../src/store";
import { gmDeletedKeys, gmValues, testStorage } from "./setup";

const KEY = "eh:test:v1";
const VERSION = 3;

/** Decode keeps the numbers in a list payload and reduces any other junk to empty. */
function decodeNumbers(raw: unknown): number[] {
  return Array.isArray(raw) ? raw.filter((item): item is number => typeof item === "number") : [];
}

function numbersStore(adapter: StorageAdapter): Store<number[]> {
  return createStore<number[]>(
    { key: KEY, version: VERSION, empty: () => [], decode: decodeNumbers },
    adapter,
  );
}

describe("the shared store", () => {
  test("returns the fresh value for a missing key", () => {
    const store = numbersStore(testStorage());

    expect(store.read()).toEqual([]);
  });

  test("rejects a record written by another version", () => {
    const storage = testStorage({ [KEY]: { version: VERSION - 1, values: [1, 2] } });
    const store = numbersStore(storage);

    expect(store.read()).toEqual([]);
    expect(storage.values.get(KEY)).toEqual({ version: VERSION - 1, values: [1, 2] });
  });

  test("reduces a payload the decoder does not recognise to the empty value", () => {
    expect(numbersStore(testStorage({ [KEY]: "not a list" })).read()).toEqual([]);
    expect(
      numbersStore(testStorage({ [KEY]: { version: VERSION, values: { nope: true } } })).read(),
    ).toEqual([]);
  });

  test("salvages the valid entries around junk instead of rejecting the whole payload", () => {
    const storage = testStorage({ [KEY]: { version: VERSION, values: [1, "x", 2, null] } });

    expect(numbersStore(storage).read()).toEqual([1, 2]);
  });

  test("rejects a raw payload with no envelope, even when the decoder accepts it", () => {
    const storage = testStorage({ [KEY]: [7, 8] });
    const store = numbersStore(storage);

    expect(store.read()).toEqual([]);

    store.write([9]);
    expect(storage.values.get(KEY)).toEqual({ version: VERSION, values: [9] });
    expect(store.read()).toEqual([9]);
  });

  test("reads values inside a matching envelope", () => {
    const storage = testStorage({ [KEY]: { version: VERSION, values: [5] } });

    expect(numbersStore(storage).read()).toEqual([5]);
  });

  test("removes the record through the adapter", () => {
    const storage = testStorage({ [KEY]: { version: VERSION, values: [1] } });
    const store = numbersStore(storage);

    store.remove();

    expect(storage.values.has(KEY)).toBe(false);
    expect(store.read()).toEqual([]);
  });

  test("contains adapter failures instead of propagating them", () => {
    const adversarial: StorageAdapter = {
      read() {
        throw new Error("read denied");
      },
      write() {
        throw new Error("write denied");
      },
      remove() {
        throw new Error("remove denied");
      },
    };
    const store = numbersStore(adversarial);

    expect(store.read()).toEqual([]);
    expect(store.write([1])).toBe(false);
    expect(store.remove()).toBe(false);
  });

  test("delivers another tab's write decoded, and never its own writes", () => {
    const storage = testStorage();
    const store = numbersStore(storage);
    const seen: number[][] = [];
    const stop = store.subscribeExternal((value) => seen.push(value));

    store.write([1]);
    expect(seen).toEqual([]);

    storage.emitExternal(KEY, { version: VERSION, values: [2, 3] });
    expect(seen).toEqual([[2, 3]]);

    storage.emitExternal(KEY, { version: VERSION - 1, values: [9] });
    expect(seen).toEqual([[2, 3], []]);

    stop();
    storage.emitExternal(KEY, { version: VERSION, values: [4] });
    expect(seen).toEqual([[2, 3], []]);
  });
});

interface GmGlobals {
  GM_getValue?: ((key: string, fallback?: unknown) => unknown) | undefined;
  GM_setValue?: ((key: string, value: unknown) => void) | undefined;
  GM_deleteValue?: ((key: string) => void) | undefined;
  GM_addValueChangeListener?:
    | ((
        key: string,
        listener: (key: string, oldValue: unknown, newValue: unknown, remote: boolean) => void,
      ) => number)
    | undefined;
}

describe("the userscript storage adapter", () => {
  const globals = globalThis as unknown as GmGlobals;
  // Bun runs every file in one process, so a manager stubbed to throw here would poison the
  // GM-backed suites that run after this file. Put the preload shim back after each case.
  const shim = {
    get: globals.GM_getValue,
    set: globals.GM_setValue,
    delete: globals.GM_deleteValue,
    watch: globals.GM_addValueChangeListener,
  };
  afterEach(() => {
    globals.GM_getValue = shim.get;
    globals.GM_setValue = shim.set;
    globals.GM_deleteValue = shim.delete;
    globals.GM_addValueChangeListener = shim.watch;
  });

  test("reads, writes and deletes through the manager", () => {
    const storage = gmStorage();

    storage.write("k", { a: 1 });
    expect(storage.read("k")).toEqual({ a: 1 });
    storage.remove("k");
    expect(gmDeletedKeys).toEqual(["k"]);
    expect(storage.read("k")).toBeUndefined();
  });

  test("falls back to writing null when the manager has no delete API", () => {
    globals.GM_deleteValue = undefined;
    const storage = gmStorage();

    storage.write("k", 1);
    storage.remove("k");

    expect(gmValues.get("k")).toBeNull();
  });

  test("lets a refused manager write throw from the raw adapter without reporting it", () => {
    let failures = 0;
    const stop = onStorageFailure(() => {
      failures += 1;
    });
    globals.GM_setValue = () => {
      throw new Error("quota");
    };

    expect(() => gmStorage().write("k", 1)).toThrow("quota");
    stop();

    expect(failures).toBe(0);
  });

  test("reports every refused store write and returns false", () => {
    let failures = 0;
    const stop = onStorageFailure(() => {
      failures += 1;
    });
    globals.GM_setValue = () => {
      throw new Error("quota");
    };
    const store = numbersStore(gmStorage());

    expect(store.write([1])).toBe(false);
    expect(store.write([2])).toBe(false);
    stop();

    expect(failures).toBe(2);
  });

  test("contains a throwing manager on read but lets write and remove throw", () => {
    globals.GM_getValue = () => {
      throw new Error("read denied");
    };
    globals.GM_setValue = () => {
      throw new Error("write denied");
    };
    globals.GM_deleteValue = () => {
      throw new Error("delete denied");
    };
    const storage = gmStorage();

    expect(storage.read("k")).toBeUndefined();
    expect(() => storage.write("k", 1)).toThrow("write denied");
    expect(() => storage.remove("k")).toThrow("delete denied");
  });

  test("forwards remote value changes and drops non-remote events", () => {
    const listeners = new Map<
      string,
      (key: string, oldValue: unknown, newValue: unknown, remote: boolean) => void
    >();
    globals.GM_addValueChangeListener = (key, listener) => {
      listeners.set(key, listener);
      return 1;
    };
    const storage = gmStorage();
    const seen: unknown[] = [];
    storage.watch?.("watch-key", (value) => seen.push(value));

    const fire = listeners.get("watch-key");
    if (fire === undefined) {
      throw new Error("no manager listener was registered");
    }
    fire("watch-key", undefined, { a: 1 }, false);
    expect(seen).toEqual([]);
    fire("watch-key", undefined, { a: 1 }, true);
    expect(seen).toEqual([{ a: 1 }]);

    // Another tab writing the same value this tab just wrote is still a remote change: the
    // manager's `remote` flag, not value equality, is the boundary.
    storage.write("watch-key", { a: 2 });
    fire("watch-key", { a: 1 }, { a: 2 }, true);
    expect(seen).toEqual([{ a: 1 }, { a: 2 }]);
    fire("watch-key", { a: 2 }, { a: 3 }, true);
    expect(seen).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
  });
});

describe("the tab storage adapter", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

  afterAll(() => {
    if (descriptor === undefined) {
      delete (globalThis as unknown as Record<string, unknown>).sessionStorage;
      return;
    }
    Object.defineProperty(globalThis, "sessionStorage", descriptor);
  });

  test("reads JSON, keeps a raw string and writes or removes through the tab store", () => {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
        removeItem: (key: string) => {
          values.delete(key);
        },
      },
    });
    const storage = sessionStorageAdapter();

    storage.write("a", { n: 1 });
    expect(values.get("a")).toBe('{"n":1}');
    expect(storage.read("a")).toEqual({ n: 1 });
    values.set("raw", "not json");
    expect(storage.read("raw")).toBe("not json");
    expect(storage.read("missing")).toBeUndefined();
    storage.remove("a");
    expect(storage.read("a")).toBeUndefined();
  });

  test("contains a throwing tab store", () => {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: () => {
          throw new Error("read denied");
        },
        setItem: () => {
          throw new Error("write denied");
        },
        removeItem: () => {
          throw new Error("remove denied");
        },
      },
    });
    const storage = sessionStorageAdapter();

    expect(storage.read("a")).toBeUndefined();
    expect(() => storage.write("a", 1)).toThrow("write denied");
    expect(() => storage.remove("a")).toThrow("remove denied");
  });
});
