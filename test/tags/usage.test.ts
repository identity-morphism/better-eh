import { describe, expect, test } from "bun:test";

import { tagId } from "../../src/tags/model";
import { exportTagLearning, mergeTagLearning, recordTagUse, tagUsage } from "../../src/tags/usage";

describe("tag learning backup", () => {
  test("export carries the recorded picks", () => {
    recordTagUse("female", "exportmebackup");
    const id = tagId("female", "exportmebackup");
    expect(exportTagLearning().usage[id]?.count).toBeGreaterThanOrEqual(1);
  });

  test("merge adds counts, keeps the newest use, and drops junk records", () => {
    recordTagUse("female", "mergemebackup");
    const id = tagId("female", "mergemebackup");
    const before = tagUsage().get(id);
    if (before === undefined) {
      throw new Error("expected a recorded pick");
    }

    const merged = mergeTagLearning({
      usage: {
        [id]: { count: 4, lastUsed: 1 },
        [tagId("female", "onlyremote")]: { count: 2, lastUsed: 5000 },
        [tagId("female", "junkrecord")]: { count: "many", lastUsed: 5000 },
      },
      completions: {},
    });

    expect(merged.usage).toBe(2);
    const record = tagUsage().get(id);
    expect(record?.count).toBe(before.count + 4);
    expect(record?.lastUsed).toBe(before.lastUsed);
    expect(tagUsage().get(tagId("female", "onlyremote"))?.count).toBe(2);
    expect(tagUsage().has(tagId("female", "junkrecord"))).toBe(false);
  });
});
