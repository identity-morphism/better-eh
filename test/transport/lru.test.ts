import { describe, expect, test } from "bun:test";

import { createLru } from "../../src/transport/lru";

describe("createLru", () => {
  test("keeps at most the limit, evicting the oldest and never an overwritten entry", () => {
    const lru = createLru<string, number>(2);
    lru.set("a", 1);
    lru.set("b", 2);
    lru.set("c", 3);

    expect(lru.get("a")).toBeUndefined();
    expect(lru.get("b")).toBe(2);
    expect(lru.get("c")).toBe(3);

    const overwritten = createLru<string, number>(2);
    overwritten.set("a", 1);
    overwritten.set("b", 2);
    overwritten.set("a", 10);

    expect(overwritten.get("a")).toBe(10);
    expect(overwritten.get("b")).toBe(2);
  });

  test("a hit makes the entry the most recently used", () => {
    const lru = createLru<string, number>(2);
    lru.set("a", 1);
    lru.set("b", 2);
    lru.get("a");
    lru.set("c", 3);

    expect(lru.get("a")).toBe(1);
    expect(lru.get("b")).toBeUndefined();
    expect(lru.get("c")).toBe(3);
  });

  test("delete removes an entry and frees its slot", () => {
    const lru = createLru<string, number>(3);
    lru.set("a", 1);
    lru.set("b", 2);

    expect(lru.delete("a")).toBe(true);
    expect(lru.delete("missing")).toBe(false);

    expect(lru.get("a")).toBeUndefined();
    expect(lru.get("b")).toBe(2);

    // The freed slot is available: three live entries fit without dropping one.
    lru.set("c", 3);
    lru.set("d", 4);
    lru.set("e", 5);
    expect(lru.get("b")).toBeUndefined();
    expect(lru.get("e")).toBe(5);
  });

  test("a zero limit stores nothing", () => {
    const lru = createLru<string, number>(0);
    lru.set("a", 1);

    expect(lru.get("a")).toBeUndefined();
  });
});
