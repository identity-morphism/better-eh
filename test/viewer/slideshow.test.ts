import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { getSettings, updateSetting } from "../../src/settings";
import { createSlideshow } from "../../src/views/viewer-slideshow";
import { installDom } from "../ui/dom";

interface FakeSentinel {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: () => void;
}

const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
let requests = 0;
let releases = 0;

beforeEach(() => {
  installDom();
  requests = 0;
  releases = 0;
  const wakeLock = {
    request: (): Promise<FakeSentinel> => {
      requests += 1;
      const sentinel: FakeSentinel = {
        released: false,
        release: (): Promise<void> => {
          sentinel.released = true;
          releases += 1;
          return Promise.resolve();
        },
        addEventListener: () => undefined,
      };
      return Promise.resolve(sentinel);
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent: "test", wakeLock },
  });
  updateSetting("slideshowSeconds", 5);
});

afterEach(() => {
  updateSetting("slideshowSeconds", 0);
  if (navigatorDescriptor !== undefined) {
    Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
  }
  expect(getSettings().slideshowSeconds).toBe(0);
});

async function flush(): Promise<void> {
  await Bun.sleep(0);
  await Promise.resolve();
}

describe("createSlideshow wake lock", () => {
  test("holds the screen awake while running and releases it on stop", async () => {
    const button = document.createElement("button");
    document.body.append(button);
    const slideshow = createSlideshow({
      button,
      signal: new AbortController().signal,
      nextHref: () => "https://e-hentai.org/s/hash/2-111",
      goNext: () => undefined,
    });

    button.click();
    await flush();
    expect(slideshow.active).toBe(true);
    expect(requests).toBe(1);

    button.click();
    expect(slideshow.active).toBe(false);
    expect(releases).toBe(1);

    // Stopping twice must not release again.
    slideshow.stop();
    expect(releases).toBe(1);
  });

  test("releases the lock when the view's signal aborts", async () => {
    const button = document.createElement("button");
    document.body.append(button);
    const controller = new AbortController();
    createSlideshow({
      button,
      signal: controller.signal,
      nextHref: () => "https://e-hentai.org/s/hash/2-111",
      goNext: () => undefined,
    });

    button.click();
    await flush();
    expect(requests).toBe(1);

    controller.abort();
    expect(releases).toBe(1);
  });
});
