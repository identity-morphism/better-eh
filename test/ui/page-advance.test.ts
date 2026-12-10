import { describe, expect, test } from "bun:test";

import { advancePage, registerPageAdvance } from "../../src/ui/page-advance";

describe("registerPageAdvance", () => {
  test("a stale unregister does not clobber the live registration", async () => {
    const staleOff = registerPageAdvance(() => Promise.resolve(true));
    const liveOff = registerPageAdvance(() => Promise.resolve(false));

    staleOff();

    expect(await advancePage()).toBe(false);
    liveOff();
    expect(await advancePage()).toBe(false);
  });
});
