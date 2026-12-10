import { describe, expect, test } from "bun:test";

import { createStore } from "../../src/store";
import type { Snapshot } from "../../src/tags/snapshot";
import { createSnapshot } from "../../src/tags/snapshot";
import { testStorage } from "../setup";

interface StoredNumber {
  readonly value: number | null;
  readonly updated: number;
}

interface HarnessOptions {
  ttlMs: number;
  retryMs: number;
  onError: "throw" | "cached";
  download: () => Promise<number>;
  seed?: StoredNumber | null;
  onEncode?: (value: number) => void;
  reads?: { count: number };
}

interface Harness {
  snapshot: Snapshot<number>;
  /** Write a stored record after creation, as another tab or a seeding test would. */
  seedStored: (stored: StoredNumber) => void;
  /** Deliver a stored record written by another tab. */
  externalStored: (stored: StoredNumber) => void;
}

function numberSnapshot(options: HarnessOptions): Harness {
  const storage = testStorage();
  const store = createStore<StoredNumber>(
    {
      key: "test-snapshot",
      version: 1,
      empty: () => ({ value: null, updated: 0 }),
      decode: (raw) =>
        typeof raw === "object" && raw !== null && "value" in raw && "updated" in raw
          ? (raw as StoredNumber)
          : { value: null, updated: 0 },
    },
    storage,
  );
  if (options.seed) {
    store.write(options.seed);
  }
  const snapshot = createSnapshot<StoredNumber, number>({
    label: "test",
    ttlMs: options.ttlMs,
    retryMs: options.retryMs,
    onError: options.onError,
    store,
    decodeStored: (stored) => {
      if (options.reads) {
        options.reads.count++;
      }
      return stored.value === null ? null : { value: stored.value, updated: stored.updated };
    },
    encodeStored: (value, updated) => {
      options.onEncode?.(value);
      return { value, updated };
    },
    download: options.download,
  });
  return {
    snapshot,
    seedStored: (stored) => {
      store.write(stored);
    },
    externalStored: (stored) => {
      storage.emitExternal("test-snapshot", { version: 1, values: stored });
    },
  };
}

describe("cached snapshots", () => {
  test("serves storage synchronously and re-reads until something is cached", () => {
    const reads = { count: 0 };
    const { snapshot, seedStored } = numberSnapshot({
      ttlMs: 60_000,
      retryMs: 60_000,
      onError: "throw",
      download: () => Promise.reject(new Error("unexpected download")),
      reads,
    });

    // No cache yet: every read consults storage rather than memoizing the miss.
    expect(snapshot.get()).toBeNull();
    seedStored({ value: 7, updated: 1_000 });
    expect(snapshot.get()).toBe(7);
    expect(snapshot.get()).toBe(7);
    expect(snapshot.updated()).toBe(1_000);
    expect(reads.count).toBe(2);
  });

  test("serves a fresh cache without downloading", async () => {
    let downloads = 0;
    const { snapshot } = numberSnapshot({
      ttlMs: 60_000,
      retryMs: 60_000,
      onError: "throw",
      download: () => {
        downloads++;
        return Promise.resolve(2);
      },
      seed: { value: 1, updated: Date.now() },
    });

    await expect(snapshot.load()).resolves.toBe(1);
    expect(downloads).toBe(0);
  });

  test("serves a stale cache immediately and refreshes it in the background", async () => {
    const gate = Promise.withResolvers<number>();
    const stored = Promise.withResolvers<void>();
    const seen: number[] = [];
    const { snapshot } = numberSnapshot({
      ttlMs: 1_000,
      retryMs: 1_000,
      onError: "throw",
      download: () => gate.promise,
      seed: { value: 1, updated: 0 },
      onEncode: () => {
        stored.resolve();
      },
    });
    snapshot.onChange((value) => {
      seen.push(value);
    });

    await expect(snapshot.load()).resolves.toBe(1);

    gate.resolve(2);
    await stored.promise;

    expect(snapshot.get()).toBe(2);
    expect(snapshot.updated()).toBeGreaterThan(0);
    expect(seen).toEqual([2]);
  });

  test("suppresses another attempt inside the retry window", async () => {
    const gate = Promise.withResolvers<number>();
    const stored = Promise.withResolvers<void>();
    let downloads = 0;
    const { snapshot } = numberSnapshot({
      ttlMs: -1,
      retryMs: 60_000,
      onError: "throw",
      download: () => {
        downloads++;
        return gate.promise;
      },
      seed: { value: 1, updated: 0 },
      onEncode: () => {
        stored.resolve();
      },
    });

    await expect(snapshot.load()).resolves.toBe(1);
    gate.resolve(2);
    await stored.promise;

    await expect(snapshot.load()).resolves.toBe(2);
    expect(downloads).toBe(1);
  });

  test("shares one in-flight download", async () => {
    const gate = Promise.withResolvers<number>();
    let downloads = 0;
    const { snapshot } = numberSnapshot({
      ttlMs: 1_000,
      retryMs: 1_000,
      onError: "throw",
      download: () => {
        downloads++;
        return gate.promise;
      },
    });

    const first = snapshot.load();
    const second = snapshot.load();

    expect(downloads).toBe(1);
    expect(second).toBe(first);

    gate.resolve(3);
    await expect(first).resolves.toBe(3);
    expect(snapshot.get()).toBe(3);
  });

  test("a forced load supersedes an in-flight one", async () => {
    const first = Promise.withResolvers<number>();
    const second = Promise.withResolvers<number>();
    const writes: number[] = [];
    let downloads = 0;
    const { snapshot } = numberSnapshot({
      ttlMs: 60_000,
      retryMs: 60_000,
      onError: "throw",
      download: () => {
        downloads++;
        return downloads === 1 ? first.promise : second.promise;
      },
      onEncode: (value) => {
        writes.push(value);
      },
    });

    const superseded = snapshot.load(true);
    const fresh = snapshot.load(true);

    second.resolve(2);
    await expect(fresh).resolves.toBe(2);

    first.resolve(1);
    await expect(superseded).resolves.toBe(2);
    expect(snapshot.get()).toBe(2);
    expect(writes).toEqual([2]);
  });

  test("retries after a failed download when nothing is cached", async () => {
    let downloads = 0;
    const { snapshot } = numberSnapshot({
      ttlMs: 1_000,
      retryMs: 60_000,
      onError: "throw",
      download: () => {
        downloads++;
        return Promise.reject(new Error("mirrors down"));
      },
    });

    await expect(snapshot.load()).rejects.toThrow("mirrors down");
    await expect(snapshot.load()).rejects.toThrow("mirrors down");
    expect(downloads).toBe(2);
    expect(snapshot.get()).toBeNull();
  });

  test("honours the cached-error policy with and without a cache", async () => {
    const cached = numberSnapshot({
      ttlMs: 1_000,
      retryMs: 1_000,
      onError: "cached",
      download: () => Promise.reject(new Error("mirrors down")),
      seed: { value: 4, updated: 0 },
    }).snapshot;
    await expect(cached.load(true)).resolves.toBe(4);
    expect(cached.get()).toBe(4);

    const empty = numberSnapshot({
      ttlMs: 1_000,
      retryMs: 1_000,
      onError: "cached",
      download: () => Promise.reject(new Error("mirrors down")),
    }).snapshot;
    await expect(empty.load()).resolves.toBeNull();
  });

  test("publishes a rebound value and notifies listeners once", () => {
    const seen: number[] = [];
    const { snapshot } = numberSnapshot({
      ttlMs: 60_000,
      retryMs: 60_000,
      onError: "throw",
      download: () => Promise.resolve(2),
      seed: { value: 1, updated: 1_000 },
    });
    const stop = snapshot.onChange((value) => {
      seen.push(value);
    });

    snapshot.publish(5);
    stop();
    snapshot.publish(6);

    expect(snapshot.get()).toBe(6);
    expect(snapshot.updated()).toBe(1_000);
    expect(seen).toEqual([5]);
  });

  test("another tab's stored value replaces the cache and notifies", () => {
    const { snapshot, externalStored } = numberSnapshot({
      ttlMs: 1000,
      retryMs: 0,
      onError: "throw",
      seed: { value: 1, updated: Date.now() },
      download: () => Promise.resolve(2),
    });
    const seen: number[] = [];
    snapshot.onChange((value) => seen.push(value));

    expect(snapshot.get()).toBe(1);
    externalStored({ value: 7, updated: Date.now() });
    expect(snapshot.get()).toBe(7);
    expect(seen).toEqual([7]);

    externalStored({ value: null, updated: 0 });
    expect(snapshot.get()).toBeNull();
    expect(seen).toEqual([7]);
  });
});
