import { describe, expect, test } from "bun:test";

import { createImageCache } from "../../src/fetch/image-cache";

function cache(limit: number) {
  const evicted: string[] = [];
  const value = createImageCache<string>({
    limit,
    onEvict: (_value, src) => {
      evicted.push(src);
    },
  });
  return { value, evicted };
}

describe("createImageCache", () => {
  test("evicts the page farthest from the current one, not the oldest", () => {
    const { value, evicted } = cache(3);
    value.setCurrentPage(10);
    value.set("a", "a", 9);
    value.set("b", "b", 11);
    value.set("c", "c", 12);
    value.set("d", "d", 15);

    expect(evicted).toEqual(["d"]);
    expect(value.get("a")).toBe("a");
    expect(value.get("d")).toBeUndefined();
  });

  test("uses recency to break distance ties", () => {
    const { value, evicted } = cache(2);
    value.setCurrentPage(10);
    value.set("old", "old", 10);
    value.set("new", "new", 10);
    value.get("old");
    value.set("third", "third", 10);

    expect(evicted).toEqual(["new"]);
    expect(value.get("old")).toBe("old");
  });

  test("re-centring changes which entry is farthest", () => {
    const { value, evicted } = cache(3);
    value.setCurrentPage(10);
    value.set("a", "a", 8);
    value.set("b", "b", 11);
    value.set("c", "c", 12);
    value.setCurrentPage(20);
    value.set("d", "d", 19);

    expect(evicted).toEqual(["a"]);
  });

  test("shrinking the limit drops the farthest entries first", () => {
    const { value, evicted } = cache(4);
    value.setCurrentPage(10);
    value.set("near", "near", 9);
    value.set("far", "far", 14);
    value.set("mid", "mid", 12);
    value.set("other", "other", 8);
    value.setLimit(2);

    expect(evicted.sort()).toEqual(["far", "mid"]);
    expect(value.get("near")).toBe("near");
    expect(value.get("other")).toBe("other");
  });

  test("clear reports every entry and empties the cache", () => {
    const { value, evicted } = cache(4);
    value.set("a", "a", 1);
    value.set("b", "b", 2);
    value.clear();

    expect(evicted.sort()).toEqual(["a", "b"]);
    expect(value.get("a")).toBeUndefined();
    expect(value.get("b")).toBeUndefined();
  });

  test("delete does not report an eviction", () => {
    const { value, evicted } = cache(1);
    value.set("a", "a", 1);
    expect(value.delete("a")).toBe(true);
    expect(value.delete("a")).toBe(false);
    expect(evicted).toEqual([]);
  });
});
