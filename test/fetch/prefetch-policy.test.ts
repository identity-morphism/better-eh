import { describe, expect, test } from "bun:test";

import { createPrefetchPolicy } from "../../src/fetch/prefetch-policy";
import type { PageData } from "../../src/types";

const GALLERY = "https://e-hentai.org/g/1/abc/";
const OTHER = "https://e-hentai.org/g/2/def/";

function page(pageNum: number, galleryHref = GALLERY): PageData {
  return {
    viewerUrl: `https://e-hentai.org/s/hash/1-${pageNum}`,
    pageNum,
    counterText: `${pageNum} / 20`,
    galleryTitle: { leading: [], primary: "Gallery", secondary: null, trailing: [] },
    imgSrc: `https://img.example/${pageNum}.jpg`,
    originalHref: null,
    nextHref: null,
    prevHref: null,
    firstHref: null,
    lastHref: null,
    fileInfo: "",
    galleryHref,
    nlToken: null,
    forumHref: null,
    searchHref: null,
  };
}

function rig(factor = 1) {
  const clock = { now: 0 };
  const policy = createPrefetchPolicy({
    now: () => clock.now,
    networkFactor: () => factor,
  });
  return { clock, policy };
}

describe("prefetch policy", () => {
  test("starts symmetric at the configured ceiling", () => {
    const { policy } = rig();
    expect(policy.plan(page(2), 2)).toEqual({ forward: 2, backward: 2 });
  });

  test("shifts the window toward the direction the reader is moving", () => {
    const { clock, policy } = rig();
    policy.plan(page(2), 2);
    clock.now += 3000;
    expect(policy.plan(page(3), 2)).toEqual({ forward: 2, backward: 2 });
    clock.now += 3000;
    expect(policy.plan(page(4), 2)).toEqual({ forward: 2, backward: 1 });
  });

  test("stops warming behind after a settled forward run", () => {
    const { clock, policy } = rig();
    policy.plan(page(2), 1);
    for (let num = 3; num <= 8; num++) {
      clock.now += 3000;
      policy.plan(page(num), 1);
    }
    expect(policy.plan(page(9), 1)).toEqual({ forward: 1, backward: 0 });
  });

  test("shrinks while the reader flips faster than pages can arrive", () => {
    const { clock, policy } = rig();
    policy.plan(page(2), 4);
    clock.now += 4000;
    policy.plan(page(3), 4);
    let plan = { forward: 0, backward: 0 };
    for (let num = 4; num <= 6; num++) {
      clock.now += 200;
      plan = policy.plan(page(num), 4);
    }
    expect(plan).toEqual({ forward: 3, backward: 1 });
  });

  test("samples a two-page spread turn for pace", () => {
    const { clock, policy } = rig();
    policy.plan(page(2), 4);
    clock.now += 4000;
    policy.plan(page(4), 4);
    let plan = { forward: 0, backward: 0 };
    for (const num of [5, 6, 7]) {
      clock.now += 200;
      plan = policy.plan(page(num), 4);
    }
    expect(plan).toEqual({ forward: 3, backward: 1 });
  });

  test("flips when the reader starts going back", () => {
    const { clock, policy } = rig();
    policy.plan(page(5), 2);
    clock.now += 3000;
    expect(policy.plan(page(4), 2)).toEqual({ forward: 2, backward: 2 });
    clock.now += 3000;
    expect(policy.plan(page(3), 2)).toEqual({ forward: 1, backward: 2 });
  });

  test("shrinks on a slow link", () => {
    const { policy } = rig(0.25);
    expect(policy.plan(page(2), 2)).toEqual({ forward: 1, backward: 1 });
    expect(policy.plan(page(2), 0)).toEqual({ forward: 0, backward: 0 });
  });

  test("a new gallery starts neutral again", () => {
    const { clock, policy } = rig();
    policy.plan(page(2), 4);
    for (const num of [3, 4, 5]) {
      clock.now += 200;
      policy.plan(page(num), 4);
    }

    clock.now += 200;
    // A carried direction or pace from the fast forward run would shrink this window.
    expect(policy.plan(page(2, OTHER), 4)).toEqual({ forward: 4, backward: 4 });
  });

  test("a remount for the same page is not another turn", () => {
    const { clock, policy } = rig();
    policy.plan(page(2), 4);
    clock.now += 200;
    policy.plan(page(3), 4);
    clock.now += 10_000;

    // The remount must not consume the long gap and reset the pace clock.
    expect(policy.plan(page(3), 4)).toEqual({ forward: 2, backward: 2 });
    clock.now += 200;
    expect(policy.plan(page(4), 4)).toEqual({ forward: 4, backward: 3 });
  });

  test("reset forgets pace and direction", () => {
    const { clock, policy } = rig();
    policy.plan(page(2), 2);
    clock.now += 3000;
    policy.plan(page(3), 2);
    policy.reset();
    expect(policy.plan(page(3), 2)).toEqual({ forward: 2, backward: 2 });
  });
});
