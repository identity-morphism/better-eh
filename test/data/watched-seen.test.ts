import { beforeEach, describe, expect, test } from "bun:test";

import { markWatchedSeen, watchedSeenAt } from "../../src/data/watched-seen";

const KEY = "eh:watched-seen:v1";

beforeEach(() => {
  GM_setValue(KEY, {});
});

describe("watched seen stamp", () => {
  test("starts at zero and only moves forward", () => {
    expect(watchedSeenAt()).toBe(0);

    markWatchedSeen(5000);
    expect(watchedSeenAt()).toBe(5000);

    markWatchedSeen(4000);
    expect(watchedSeenAt()).toBe(5000);

    markWatchedSeen(6000);
    expect(watchedSeenAt()).toBe(6000);
  });

  test("reads a stored envelope and falls back to zero on junk", () => {
    GM_setValue(KEY, { version: 1, values: 1234 });
    expect(watchedSeenAt()).toBe(1234);

    GM_setValue(KEY, { version: 1, values: "soon" });
    expect(watchedSeenAt()).toBe(0);

    GM_setValue(KEY, { version: 99, values: 1234 });
    expect(watchedSeenAt()).toBe(0);
  });
});
