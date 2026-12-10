/**
 * One persistence seam for every small userscript store.
 *
 * A store owns the mechanics: reading an unknown payload, rejecting a record written by another
 * version, decoding the payload, and reporting a refused write once while the in-memory value keeps
 * working. Each module still owns its key, its domain shape, and the policy that decides what a
 * fresh value is.
 *
 * Records are written as `{ version, values }`. Only that envelope is read: a missing or outdated
 * record yields the store's fresh value, so the version check cannot be bypassed by a raw payload.
 * `subscribeExternal` decodes another tab's write through the same envelope for subscribers.
 */

import { createEmitter } from "./emitter";
import { isRecord } from "./guards";

export interface StorageAdapter {
  read(key: string): unknown;
  write(key: string, value: unknown): void;
  remove(key: string): void;
  /**
   * Observe writes made by other tabs: `listener` receives the raw stored value for `key`. Adapters
   * without a cross-tab channel (session storage, tests) omit this and never fire.
   */
  watch?(key: string, listener: (value: unknown) => void): void;
}

export interface StoreOptions<T> {
  key: string;
  version: number;
  /** Fresh value for a missing, outdated or corrupt record. */
  empty: () => T;
  /**
   * Reduce the stored payload to `T`. Should not throw: junk reduces to the empty-equivalent (the
   * module's existing normalizer already does this), so one bad field cannot discard the valid
   * neighbours a field-by-field salvage would have kept. The store guards a throwing decoder anyway
   * and falls back to `empty()`.
   */
  decode: (raw: unknown) => T;
}

export interface Store<T> {
  read(): T;
  /** Persist one value; false when the adapter refused the write (reported once to listeners). */
  write(value: T): boolean;
  /** Drop the stored record; the next read starts from `empty()`. False when the drop was refused. */
  remove(): boolean;
  /**
   * Hear about writes from other tabs, decoded like a read. Local writes never fire this, so
   * subscribers only reconcile state they did not make themselves.
   */
  subscribeExternal(listener: (value: T) => void): () => void;
}

/** One channel for a manager refusing a write; every refusal emits (the shell toasts once). */
const storageFailures = createEmitter<void>();

/** Subscribe to a failed userscript-storage write. Returns the unsubscribe function. */
export function onStorageFailure(listener: () => void): () => void {
  return storageFailures.subscribe(listener);
}

function reportStorageFailure(): void {
  storageFailures.emit();
}

interface Envelope {
  version: number;
  values: unknown;
}

function isEnvelope(value: unknown): value is Envelope {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value.version === "number" && "values" in value;
}

/** Unwrap one stored record: decode the values only when the envelope version matches. */
function unwrapEnvelope<T>(
  raw: unknown,
  version: number,
  decode: (raw: unknown) => T,
  empty: () => T,
): T {
  if (!isEnvelope(raw) || raw.version !== version) {
    return empty();
  }
  try {
    return decode(raw.values);
  } catch {
    return empty();
  }
}

export function createStore<T>(
  options: StoreOptions<T>,
  adapter: StorageAdapter = gmStorage(),
): Store<T> {
  const { key, version, empty, decode } = options;

  const external = new Set<(value: T) => void>();
  let watching = false;

  return {
    read(): T {
      try {
        return unwrapEnvelope(adapter.read(key), version, decode, empty);
      } catch {
        return empty();
      }
    },

    write(value: T): boolean {
      try {
        adapter.write(key, { version, values: value });
        return true;
      } catch {
        // Persistence is a convenience; the in-memory view keeps working without it.
        reportStorageFailure();
        return false;
      }
    },

    remove(): boolean {
      try {
        adapter.remove(key);
        return true;
      } catch {
        // Best effort: a failed delete leaves a stale value behind.
        reportStorageFailure();
        return false;
      }
    },

    subscribeExternal(listener: (value: T) => void): () => void {
      external.add(listener);
      if (!watching && adapter.watch) {
        watching = true;
        adapter.watch(key, (raw) => {
          const value = unwrapEnvelope(raw, version, decode, empty);
          for (const current of [...external]) {
            current(value);
          }
        });
      }
      return () => {
        external.delete(listener);
      };
    },
  };
}

/** A list store: `decode` reduces the raw payload to the module's entry list. */
export function createListStore<T>(
  key: string,
  version: number,
  decode: (raw: unknown) => T[],
  adapter?: StorageAdapter,
): Store<T[]> {
  return createStore<T[]>({ key, version, empty: () => [], decode }, adapter);
}

interface GreasemonkeyGlobals {
  GM_getValue?: (key: string, fallback?: unknown) => unknown;
  GM_setValue?: (key: string, value: unknown) => void;
  GM_deleteValue?: (key: string) => void;
  GM_addValueChangeListener?: (
    key: string,
    listener: (key: string, oldValue: unknown, newValue: unknown, remote: boolean) => void,
  ) => number;
}

let sharedGmAdapter: StorageAdapter | null = null;

/** Userscript value storage, resolved lazily so tests and sandboxed frames may replace it. */
export function gmStorage(): StorageAdapter {
  if (sharedGmAdapter) {
    return sharedGmAdapter;
  }
  const globals = globalThis as unknown as GreasemonkeyGlobals;

  // Cross-tab watching: one manager listener per watched key, fanned out to subscribers. The
  // manager's `remote` flag is the boundary: a tab never receives its own writes.
  const watchers = new Map<string, Set<(value: unknown) => void>>();
  const registered = new Set<string>();
  const tryRegister = (key: string): void => {
    if (registered.has(key) || globals.GM_addValueChangeListener === undefined) {
      return;
    }
    registered.add(key);
    globals.GM_addValueChangeListener(key, (_key, _oldValue, newValue, remote) => {
      if (!remote) {
        return;
      }
      for (const current of [...(watchers.get(key) ?? [])]) {
        current(newValue);
      }
    });
  };

  sharedGmAdapter = {
    read(key) {
      try {
        return globals.GM_getValue?.(key, undefined);
      } catch {
        return undefined;
      }
    },

    write(key, value) {
      // A missing backend is a refused write, not a silent success: the store reports it once.
      if (globals.GM_setValue === undefined) {
        throw new Error("userscript storage is unavailable");
      }
      globals.GM_setValue(key, value);
      // A manager API that appeared after the first watch attempt registers on the next write.
      for (const watched of watchers.keys()) {
        tryRegister(watched);
      }
    },

    remove(key) {
      if (globals.GM_deleteValue) {
        globals.GM_deleteValue(key);
        return;
      }
      if (globals.GM_setValue === undefined) {
        throw new Error("userscript storage is unavailable");
      }
      globals.GM_setValue(key, null);
    },

    watch(key, listener) {
      let set = watchers.get(key);
      if (set === undefined) {
        set = new Set();
        watchers.set(key, set);
      }
      set.add(listener);
      tryRegister(key);
    },
  };
  return sharedGmAdapter;
}

function decodeWebStorage(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

/** Per-tab HTML storage, used for context that must not outlive the tab session. */
export function sessionStorageAdapter(): StorageAdapter {
  const storage = (): Storage | undefined => {
    try {
      return typeof globalThis.sessionStorage === "undefined"
        ? undefined
        : globalThis.sessionStorage;
    } catch {
      return undefined;
    }
  };

  return {
    read(key) {
      try {
        const raw = storage()?.getItem(key) ?? null;
        return raw === null ? undefined : decodeWebStorage(raw);
      } catch {
        return undefined;
      }
    },

    write(key, value) {
      const tabStorage = storage();
      if (tabStorage === undefined) {
        throw new Error("session storage is unavailable");
      }
      tabStorage.setItem(key, JSON.stringify(value));
    },

    remove(key) {
      const tabStorage = storage();
      if (tabStorage === undefined) {
        throw new Error("session storage is unavailable");
      }
      tabStorage.removeItem(key);
    },
  };
}
