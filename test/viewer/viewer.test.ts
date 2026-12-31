import { afterEach, beforeEach, describe, expect, mock, test, vi } from "bun:test";

import {
  Element,
  HTMLElement as LinkedomElement,
  HTMLInputElement as LinkedomHTMLInputElement,
  HTMLSelectElement,
  HTMLTextAreaElement,
} from "linkedom";

import { getLibraryEntry, liveLastPage } from "../../src/data/library";
import { isImageCached, preloadImage, resetImages } from "../../src/fetch/images";
import type { PrefetchSlot } from "../../src/fetch/prefetch";
import { takeGalleryAnchor } from "../../src/gallery-anchor";
import { parsePageFileInfo } from "../../src/parse/viewer";
import { DEFAULT_SETTINGS, getSettings, updateSetting, updateSettings } from "../../src/settings";
import type { PageData } from "../../src/types";
import { loadedThumbs, resetPageJumpCache } from "../../src/ui/page-jump";
import type { ViewContext } from "../../src/views/context";
import { loadFixture } from "../parse-dom";
import { dispatchClick, dispatchKey, flushMicrotasks } from "../ui/async";
import { installDom, mountHost, requireNode, viewContext } from "../ui/dom";
import { pageData as page } from "../ui/fixtures";
import { installTestObservers, TestResizeObserver } from "../ui/observers";

function imageSrc(data: PageData): string {
  if (data.imgSrc === null) {
    throw new Error("viewer fixture page has no image");
  }
  return data.imgSrc;
}

const GALLERY = "https://e-hentai.org/g/123456/abcdef1234/";
const VIEWER = "https://e-hentai.org/s/hash/123456-2";
const NEXT = "https://e-hentai.org/s/hash/123456-3";
const NEXT_NEXT = "https://e-hentai.org/s/hash/123456-4";

interface ViewerCall {
  url: string;
  options: unknown;
}

const state = {
  pages: new Map<string, PageData>(),
  viewerCalls: [] as ViewerCall[],
  retry: null as PageData | null,
  retryCalls: [] as PageData[],
  prefetched: [] as PageData[],
  prefetchCancels: 0,
  prefetchSlots: [] as PrefetchSlot[],
  prefetchListeners: new Set<(slots: readonly PrefetchSlot[]) => void>(),
  emitPrefetch(slots: PrefetchSlot[]): void {
    state.prefetchSlots = slots;
    for (const listener of state.prefetchListeners) {
      listener(slots);
    }
  },
  toasts: [] as string[],
  documentCalls: [] as string[],
  documentResponse: null as null | (() => Promise<{ doc: Document; url: string }>),
};

void mock.module("../../src/transport/loader", () => ({
  loader: {
    viewerPage: (url: string, options?: unknown) => {
      state.viewerCalls.push({ url, options });
      const found = state.pages.get(url);
      return found ? Promise.resolve(found) : Promise.reject(new Error(`no page for ${url}`));
    },
    retryWithNl: (data: PageData) => {
      state.retryCalls.push(data);
      return Promise.resolve(state.retry);
    },
    document: (url: string) => {
      state.documentCalls.push(url);
      return state.documentResponse !== null
        ? state.documentResponse()
        : Promise.reject(new Error(`no document for ${url}`));
    },
  },
}));

void mock.module("../../src/fetch/prefetch", () => ({
  createPrefetcher: () => {
    let lastWarm: { galleryHref: string | null; pageNum: number } | null = null;
    let lastStepSign = 0;
    return {
      warm: (data: PageData) => {
        if (lastWarm !== null && lastWarm.galleryHref === data.galleryHref) {
          const delta = data.pageNum - lastWarm.pageNum;
          if (Number.isFinite(delta) && delta !== 0) {
            lastStepSign = Math.sign(delta);
          }
        } else {
          lastStepSign = 0;
        }
        lastWarm = { galleryHref: data.galleryHref, pageNum: data.pageNum };
        state.prefetched.push(data);
        state.emitPrefetch([{ offset: 0, page: data, src: data.imgSrc, image: "current" }]);
      },
      plan: () => {
        const count = getSettings().prefetchCount;
        if (lastStepSign > 0) {
          return { forward: count, backward: 0 };
        }
        if (lastStepSign < 0) {
          return { forward: 0, backward: count };
        }
        return { forward: count, backward: count };
      },
      cancel: () => {
        state.prefetchCancels += 1;
      },
      slots: () => state.prefetchSlots,
      subscribe: (listener: (slots: readonly PrefetchSlot[]) => void) => {
        state.prefetchListeners.add(listener);
        listener(state.prefetchSlots);
        return () => {
          state.prefetchListeners.delete(listener);
        };
      },
    };
  },
}));

void mock.module("../../src/ui/toast", () => ({
  showToast: (text: string) => {
    state.toasts.push(text);
  },
}));

// The loader, prefetcher and toast mocks must be registered before viewer.ts is evaluated, so this
// import cannot be static.
const { mountViewer } = await import("../../src/views/viewer");
const { resetPrefetchMemory } = await import("../../src/views/viewer-strip");

/** Stand-in for the detached `new Image()` probe the original upgrade loads. */
class TestProbeImage {
  static instances: TestProbeImage[] = [];

  onload: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readonly complete = false;
  readonly naturalWidth = 1600;
  readonly naturalHeight = 2400;
  readonly clientHeight = 0;
  src = "";

  constructor() {
    TestProbeImage.instances.push(this);
  }
}

interface Harness {
  ctx: ViewContext;
  controller: AbortController;
  navigations: Array<{ url: string; options?: unknown }>;
}

function harness(): Harness {
  const controller = new AbortController();
  const navigations: Array<{ url: string; options?: unknown }> = [];
  return {
    controller,
    navigations,
    ctx: viewContext({
      signal: controller.signal,
      navigate: (url, options) => {
        navigations.push({ url, options });
      },
    }),
  };
}

/** The parsed gallery fixture the page-jump fetch resolves against (pages 1–3 of 60). */
async function galleryResponse(): Promise<{ doc: Document; url: string }> {
  return { doc: await loadFixture("gallery.html"), url: GALLERY };
}

/** Let the mount-time thumb warm land: poll until the jump cache holds the first thumb page. */
async function settleWarm(): Promise<void> {
  for (let turn = 0; turn < 25; turn++) {
    await flushMicrotasks(4);
    await Bun.sleep(0);
    if (loadedThumbs(GALLERY, 2).length > 0) {
      return;
    }
  }
}

function jumpEdit(): HTMLFormElement {
  return requireNode<HTMLFormElement>(host, "form.page-jump-edit");
}

function jumpInput(): HTMLInputElement {
  return requireNode<HTMLInputElement>(jumpEdit(), ".page-jump-input");
}

/** Type into the Go-to-page field and submit its form, then let the async jump settle. */
async function submitJump(text: string): Promise<void> {
  jumpInput().value = text;
  jumpEdit().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  // The gallery fetch reads a fixture file, so settling takes macrotask turns as well as
  // microtasks. Stop as soon as the jump lands (editor closed) or names its error (shown).
  for (let turn = 0; turn < 25; turn++) {
    await flushMicrotasks(4);
    await Bun.sleep(0);
    const error = host.querySelector<HTMLElement>(".page-jump-error");
    if (host.querySelector("form.page-jump-edit") === null || (error !== null && !error.hidden)) {
      return;
    }
  }
}

let document: Document;
let host: HTMLElement;
let active: Harness | null;
let historyBacks: number;

beforeEach(() => {
  document = installDom();
  host = mountHost(document);
  active = null;
  historyBacks = 0;
  resetPrefetchMemory();
  resetImages();
  state.pages.clear();
  state.viewerCalls.length = 0;
  state.retry = null;
  state.retryCalls.length = 0;
  state.prefetched.length = 0;
  state.prefetchCancels = 0;
  state.prefetchSlots = [];
  state.prefetchListeners.clear();
  state.toasts.length = 0;
  state.documentCalls.length = 0;
  state.documentResponse = null;
  resetPageJumpCache();
  TestProbeImage.instances.length = 0;

  installTestObservers();
  Object.assign(globalThis, {
    Element,
    HTMLElement: LinkedomElement,
    HTMLInputElement: LinkedomHTMLInputElement,
    HTMLTextAreaElement,
    HTMLSelectElement,
    Image: TestProbeImage,
    ResizeObserver: TestResizeObserver,
    history: {
      state: {},
      back: () => {
        historyBacks += 1;
      },
    },
  });
  Object.assign(window, {
    scrollTo: () => undefined,
    scrollBy: () => undefined,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    },
    cancelAnimationFrame: () => undefined,
  });
  Object.defineProperties(window, {
    innerWidth: { value: 1000, configurable: true },
    innerHeight: { value: 800, configurable: true },
    devicePixelRatio: { value: 1, configurable: true },
    scrollY: { value: 0, configurable: true },
  });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    value: 2000,
    configurable: true,
  });
  (LinkedomElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () =>
    undefined;

  updateSettings(DEFAULT_SETTINGS);
});

afterEach(() => {
  active?.controller.abort();
});

describe("mountViewer", () => {
  test("mounts the shell with the page's identity and links", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    expect(host.querySelector("#hud-title")?.textContent).toContain("A Viewer Title");
    expect(host.querySelector("#hud-title")?.textContent).toContain("Subtitle");
    expect(host.querySelector("#hud-counter")?.textContent).toBe("2 / 5");
    expect(host.querySelector("#file-info")?.textContent).toBe("1,234 KB :: 800 x 1200");

    const gallery = requireNode<HTMLAnchorElement>(host, "#hud-gallery");
    expect(gallery.getAttribute("href")).toBe(GALLERY);

    const img = requireNode<HTMLImageElement>(host, "#main-img");
    expect(img.getAttribute("src")).toBe(data.imgSrc);
    expect(img.getAttribute("alt")).toBe("A Viewer Title — page 2 / 5");

    expect(requireNode<HTMLAnchorElement>(host, "#hud-original").hidden).toBe(false);
    expect(requireNode<HTMLAnchorElement>(host, "#hud-original").getAttribute("href")).toBe(
      data.originalHref,
    );
    expect(requireNode<HTMLAnchorElement>(host, "#hud-forum").hidden).toBe(false);
    expect(requireNode<HTMLAnchorElement>(host, "#hud-search").hidden).toBe(false);

    for (const id of ["#hud-first", "#hud-prev", "#hud-next", "#hud-last"]) {
      expect(requireNode<HTMLButtonElement>(host, id).disabled).toBe(false);
    }

    expect(document.body.classList.contains("eh-viewer")).toBe(true);
  });

  test("an in-flight adopted page image survives teardown in the cache", () => {
    const data = page();
    const warmed = preloadImage(imageSrc(data));
    active = harness();
    mountViewer(host, data, active.ctx);
    expect(requireNode<HTMLImageElement>(host, "#main-img")).toBe(warmed);

    active.controller.abort();
    expect(isImageCached(imageSrc(data))).toBe(true);
  });

  test("a prefetched page image is moved into the reader instead of decoded twice", () => {
    const data = page();
    const warmed = preloadImage(imageSrc(data));
    active = harness();
    mountViewer(host, data, active.ctx);

    const img = requireNode<HTMLImageElement>(host, "#main-img");
    expect(img).toBe(warmed);
    expect(img.getAttribute("src")).toBe(data.imgSrc);
    expect(img.getAttribute("fetchpriority")).toBe("high");
  });

  test("the prefetch strip reports each warmed page in page order around the current page", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const strip = requireNode<HTMLElement>(host, "#prefetch-strip");
    expect(requireNode<HTMLElement>(host, "#img-loading").hidden).toBe(true);

    // The window is reserved up front and never changes width, so the current page keeps the same
    // screen position from page to page; missing pages hold an inert slot.
    const reserved = [...strip.querySelectorAll<HTMLElement>(".prefetch-slot")];
    expect(reserved.map((slot) => slot.dataset.offset)).toEqual(["-2", "-1", "0", "1", "2"]);
    expect(reserved.map((slot) => slot.dataset.state)).toEqual([
      "empty",
      "queued",
      "current",
      "queued",
      "queued",
    ]);
    expect(reserved.map((slot) => slot.textContent)).toEqual(["", "1", "2", "3", "4"]);
    expect(reserved[0]?.getAttribute("aria-hidden")).toBe("true");

    const previous = page({
      viewerUrl: "https://e-hentai.org/s/hash/123456-1",
      pageNum: 1,
      counterText: "1 / 5",
      imgSrc: "https://img.example/pages/1.jpg",
    });
    const next = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
    });
    state.emitPrefetch([
      { offset: 0, page: data, src: data.imgSrc, image: "current" },
      { offset: 1, page: next, src: next.imgSrc, image: "ready" },
      { offset: -1, page: previous, src: previous.imgSrc, image: "loading" },
    ]);

    expect(strip.hidden).toBe(false);
    const slots = [...strip.querySelectorAll<HTMLElement>(".prefetch-slot")];
    expect(slots.map((slot) => slot.dataset.offset)).toEqual(["-2", "-1", "0", "1", "2"]);
    expect(slots.map((slot) => slot.dataset.state)).toEqual([
      "empty",
      "loading",
      "current",
      "ready",
      "queued",
    ]);
    expect(slots.map((slot) => slot.textContent)).toEqual(["", "1", "2", "3", "4"]);
    // The arriving neighbours update the reserved cells in place; the row is never rebuilt.
    expect(slots[2]).toBe(reserved[2]);
    expect(strip.querySelectorAll("button")).toHaveLength(0);

    const loadingSlot = requireNode<HTMLElement>(strip, ".prefetch-slot[data-state='loading']");
    const readySlot = requireNode<HTMLElement>(strip, ".prefetch-slot[data-state='ready']");
    expect(loadingSlot.title).toContain("downloading image");
    expect(loadingSlot.title).toContain("1 / 5");
    expect(readySlot.title).toContain("image ready");
    expect(active.navigations).toEqual([]);
  });

  test("the prefetch strip follows its setting and subscribes only while on", () => {
    updateSetting("prefetchStrip", false);
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const strip = requireNode<HTMLElement>(host, "#prefetch-strip");
    const next = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
    });
    state.emitPrefetch([
      { offset: 0, page: data, src: data.imgSrc, image: "current" },
      { offset: 1, page: next, src: next.imgSrc, image: "ready" },
    ]);
    expect(state.prefetchListeners.size).toBe(0);
    expect(strip.hidden).toBe(true);

    updateSetting("prefetchStrip", true);
    expect(state.prefetchListeners.size).toBe(1);
    expect(strip.hidden).toBe(false);
    expect(strip.querySelectorAll(".prefetch-slot")).toHaveLength(5);

    updateSetting("prefetchStrip", false);
    expect(state.prefetchListeners.size).toBe(0);
    expect(strip.hidden).toBe(true);
    expect(strip.children.length).toBe(0);
  });

  test("a page warmed on the previous mount stays ready across the page turn", () => {
    const data = page();
    const pageFour = page({
      viewerUrl: NEXT_NEXT,
      pageNum: 4,
      counterText: "4 / 5",
      imgSrc: "https://img.example/pages/4.jpg",
    });
    active = harness();
    mountViewer(host, data, active.ctx);

    const cached = preloadImage(imageSrc(pageFour));
    Object.defineProperty(cached, "complete", { value: true });
    Object.defineProperty(cached, "naturalWidth", { value: 800 });
    state.emitPrefetch([
      { offset: 0, page: data, src: data.imgSrc, image: "current" },
      { offset: 2, page: pageFour, src: pageFour.imgSrc, image: "ready" },
    ]);

    active.controller.abort();
    // The next mount gets a fresh prefetcher, exactly like the router's remount.
    state.prefetchSlots = [];
    const pageThree = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
    });
    active = harness();
    mountViewer(host, pageThree, active.ctx);

    const slot = requireNode<HTMLElement>(
      requireNode<HTMLElement>(host, "#prefetch-strip"),
      ".prefetch-slot[data-offset='1']",
    );
    expect(slot.dataset.state).toBe("ready");
    expect(slot.textContent).toBe("4");
  });

  test("the strip window follows the measured prefetch plan", () => {
    updateSetting("prefetchCount", 1);
    const data = page({
      viewerUrl: "https://e-hentai.org/s/hash/123456-3",
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
    });
    active = harness();
    mountViewer(host, data, active.ctx);

    const strip = requireNode<HTMLElement>(host, "#prefetch-strip");
    const slots = [...strip.querySelectorAll<HTMLElement>(".prefetch-slot")];
    // A first mount plans symmetrically at the configured ceiling: one cell each way, and no
    // reserved cells beyond the plan.
    expect(slots.map((slot) => slot.dataset.offset)).toEqual(["-1", "0", "1"]);
    expect(slots.map((slot) => slot.dataset.state)).toEqual(["queued", "current", "queued"]);
  });

  test("continuous mode gives the cached page to the stack instead of the empty main image", () => {
    updateSetting("readerMode", "continuous");
    const data = page();
    const warmed = preloadImage(imageSrc(data));
    Object.defineProperty(warmed, "complete", { value: true });
    Object.defineProperty(warmed, "naturalWidth", { value: 800 });

    active = harness();
    mountViewer(host, data, active.ctx);

    const main = requireNode<HTMLImageElement>(host, "#main-img");
    expect(main.hasAttribute("src")).toBe(false);
    expect(host.querySelector(".reader-page-img")).toBe(warmed);
  });

  test("spread mode releases the adopted facing image on teardown", async () => {
    updateSetting("readerMode", "spread");
    const data = page();
    const facing = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
    });
    state.pages.set(NEXT, facing);
    const warmed = preloadImage(imageSrc(facing));
    Object.defineProperty(warmed, "complete", { value: true });
    Object.defineProperty(warmed, "naturalWidth", { value: 800 });

    active = harness();
    mountViewer(host, data, active.ctx);
    await flushMicrotasks(24);
    expect(host.querySelector("#spread-img")).toBe(warmed);

    active.controller.abort();
    expect(isImageCached(imageSrc(facing))).toBe(true);
  });

  test("aborting continuous mode returns the stack images to the cache", () => {
    updateSetting("readerMode", "continuous");
    const data = page();
    const warmed = preloadImage(imageSrc(data));
    Object.defineProperty(warmed, "complete", { value: true });
    Object.defineProperty(warmed, "naturalWidth", { value: 800 });

    active = harness();
    mountViewer(host, data, active.ctx);
    expect(host.querySelector(".reader-page-img")).toBe(warmed);

    active.controller.abort();
    expect(warmed.parentElement?.id).not.toBe("reader");
    expect(isImageCached(imageSrc(data))).toBe(true);
  });

  test("the strip shows a budget-skipped page distinctly", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    state.emitPrefetch([
      { offset: 0, page: data, src: data.imgSrc, image: "current" },
      { offset: 1, page: null, src: null, image: "skipped" },
    ]);
    const strip = requireNode<HTMLElement>(host, "#prefetch-strip");
    const skipped = requireNode<HTMLElement>(strip, ".prefetch-slot[data-offset='1']");
    expect(skipped.dataset.state).toBe("skipped");
    expect(skipped.title).toContain("over budget");
    expect(skipped.textContent).toBe("3");
  });

  test("the strip window stops at the first and last page without moving the centre", () => {
    const read = (): {
      offsets: Array<string | undefined>;
      states: Array<string | undefined>;
      labels: Array<string | null>;
    } => {
      const nodes = [
        ...requireNode<HTMLElement>(host, "#prefetch-strip").querySelectorAll<HTMLElement>(
          ".prefetch-slot",
        ),
      ];
      return {
        offsets: nodes.map((slot) => slot.dataset.offset),
        states: nodes.map((slot) => slot.dataset.state),
        labels: nodes.map((slot) => slot.textContent),
      };
    };

    const first = page({ pageNum: 1, counterText: "1 / 5", prevHref: null, firstHref: null });
    active = harness();
    mountViewer(host, first, active.ctx);
    const firstWindow = read();
    expect(firstWindow.offsets).toEqual(["-2", "-1", "0", "1", "2"]);
    expect(firstWindow.states.slice(0, 2)).toEqual(["empty", "empty"]);
    expect(firstWindow.labels).toEqual(["", "", "1", "2", "3"]);

    active.controller.abort();
    const last = page({ pageNum: 5, counterText: "5 / ?", nextHref: null, lastHref: null });
    active = harness();
    mountViewer(host, last, active.ctx);
    const lastWindow = read();
    expect(lastWindow.offsets).toEqual(["-2", "-1", "0", "1", "2"]);
    expect(lastWindow.states.slice(3)).toEqual(["empty", "empty"]);
    expect(lastWindow.labels[1]).toBe("4");
    expect(lastWindow.labels[2]).toBe("5");
  });

  test("a slow page shows loading progress until its image paints", () => {
    const data = page();
    active = harness();
    vi.useFakeTimers();
    try {
      mountViewer(host, data, active.ctx);

      const panel = requireNode<HTMLElement>(host, "#img-loading");
      expect(panel.hidden).toBe(true);
      vi.advanceTimersByTime(180);

      expect(panel.hidden).toBe(false);
      expect(host.querySelector("#img-loading-text")?.textContent).toBe("Loading page 2 / 5");

      const img = requireNode<HTMLImageElement>(host, "#main-img");
      img.onload?.(new Event("load"));
      expect(panel.hidden).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("navigation buttons use the parsed links and toast at the edges", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    dispatchClick(requireNode(host, "#hud-next"));
    dispatchClick(requireNode(host, "#hud-prev"));
    dispatchClick(requireNode(host, "#hud-first"));
    dispatchClick(requireNode(host, "#hud-last"));

    expect(active.navigations).toEqual([
      { url: NEXT, options: { replace: true } },
      { url: data.prevHref ?? "", options: { replace: true } },
      { url: data.firstHref ?? "", options: { replace: true } },
      { url: data.lastHref ?? "", options: { replace: true } },
    ]);

    active.controller.abort();
    active = harness();
    host.replaceChildren();
    const edge = page({ nextHref: null, prevHref: null, firstHref: null, lastHref: null });
    mountViewer(host, edge, active.ctx);
    state.toasts.length = 0;

    dispatchClick(requireNode(host, "#hud-next"));
    dispatchClick(requireNode(host, "#hud-prev"));
    dispatchClick(requireNode(host, "#hud-first"));
    dispatchClick(requireNode(host, "#hud-last"));

    expect(state.toasts).toEqual(["Last page", "First page", "First page", "Last page"]);
    expect(active.navigations).toEqual([]);
  });

  test("the HUD slideshow starts, advances and pauses", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    const button = requireNode<HTMLButtonElement>(host, "#hud-slideshow");

    dispatchClick(button);
    expect(state.toasts).toContain("Set a slideshow interval in Settings");
    expect(button.getAttribute("aria-label")).toBe("Start slideshow");

    updateSetting("slideshowSeconds", 5);
    const callbacks: Array<() => void> = [];
    const cleared: number[] = [];
    const originalSet = window.setInterval.bind(window);
    const originalClear = window.clearInterval.bind(window);
    Object.assign(window, {
      setInterval: (handler: TimerHandler) => {
        if (typeof handler === "function") {
          callbacks.push(handler as () => void);
        }
        return callbacks.length;
      },
      clearInterval: (handle: number) => {
        cleared.push(handle);
      },
    });
    try {
      dispatchClick(button);
      expect(button.getAttribute("aria-label")).toBe("Pause slideshow");
      expect(callbacks).toHaveLength(1);

      callbacks[0]?.();
      expect(active.navigations.at(-1)?.url).toBe(NEXT);

      dispatchClick(button);
      expect(button.getAttribute("aria-label")).toBe("Start slideshow");
      // The turn before the pause scheduled a fresh timer; stopping must clear that handle.
      expect(cleared.at(-1)).toBe(callbacks.length);
    } finally {
      updateSetting("slideshowSeconds", 0);
      active.controller.abort();
      Object.assign(window, { setInterval: originalSet, clearInterval: originalClear });
    }
  });

  test("a running slideshow advances past a failed image instead of showing the error panel", async () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    const button = requireNode<HTMLButtonElement>(host, "#hud-slideshow");

    updateSetting("slideshowSeconds", 5);
    const originalSet = window.setInterval.bind(window);
    const originalClear = window.clearInterval.bind(window);
    Object.assign(window, {
      setInterval: () => 1,
      clearInterval: () => undefined,
    });
    try {
      dispatchClick(button);
      expect(button.getAttribute("aria-label")).toBe("Pause slideshow");

      const img = requireNode<HTMLImageElement>(host, "#main-img");
      img.onerror?.(new Event("error"));
      await flushMicrotasks(12);

      // The ladder gave up on this page, and the slideshow moved to the next one at once.
      expect(active.navigations.at(-1)?.url).toBe(NEXT);
      expect(requireNode<HTMLElement>(host, "#img-error").hidden).toBe(true);
    } finally {
      updateSetting("slideshowSeconds", 0);
      active.controller.abort();
      Object.assign(window, { setInterval: originalSet, clearInterval: originalClear });
    }
  });

  test("keyboard shortcuts drive help, fit, navigation and image reload", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const help = requireNode<HTMLElement>(host, "#hud-help");
    expect(help.hidden).toBe(true);
    dispatchKey(document, "keydown", "?");
    expect(help.hidden).toBe(false);
    dispatchKey(document, "keydown", "?");
    expect(help.hidden).toBe(true);

    dispatchKey(document, "keydown", "f");
    expect(getSettings().fitHeight).toBe(false);

    dispatchKey(document, "keydown", "ArrowRight");
    dispatchKey(document, "keydown", "ArrowLeft");
    expect(active.navigations).toEqual([
      { url: NEXT, options: { replace: true } },
      { url: data.prevHref ?? "", options: { replace: true } },
    ]);

    const img = requireNode<HTMLImageElement>(host, "#main-img");
    dispatchKey(document, "keydown", "r");
    expect(img.getAttribute("src")).toContain("nl=777");
    expect(state.toasts).toContain("Reloading image");

    dispatchKey(document, "keydown", "Home");
    dispatchKey(document, "keydown", "End");
    expect(active.navigations.slice(-2)).toEqual([
      { url: data.firstHref ?? "", options: { replace: true } },
      { url: data.lastHref ?? "", options: { replace: true } },
    ]);

    dispatchKey(document, "keydown", "?");
    dispatchKey(document, "keydown", "Escape");
    expect(help.hidden).toBe(true);
    expect(active.navigations).toHaveLength(4);

    dispatchKey(document, "keydown", "Escape");
    expect(active.navigations.at(-1)?.url).toBe(GALLERY);
  });

  test("Space never reaches a window handler that also answers it", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    // Vivaldi's Fast Forward listens for Space on window bubble and leaves for the next link once
    // the document can scroll no further, so the reader has to answer the press above it.
    const seen: string[] = [];
    const record = (event: Event): void => {
      seen.push((event as KeyboardEvent).key);
    };
    window.addEventListener("keydown", record);
    try {
      dispatchKey(document, "keydown", " ");
      dispatchKey(document, "keydown", "f");
    } finally {
      window.removeEventListener("keydown", record);
    }

    expect(seen).toEqual(["f"]);
  });

  test("closing the help panel returns focus to its button", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const help = requireNode<HTMLElement>(host, "#hud-help");
    const helpButton = requireNode<HTMLButtonElement>(host, "#hud-help-btn");
    // Linkedom does not track focus; record it (the pattern banner.test.ts uses). The panel
    // is focused on open, and hiding it would drop focus to <body> before any restore ran.
    const focusLog: Element[] = [];
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => focusLog.at(-1) ?? null,
    });
    helpButton.focus = () => {
      focusLog.push(helpButton);
    };
    help.focus = () => {
      focusLog.push(help);
    };

    dispatchKey(document, "keydown", "?");
    expect(help.hidden).toBe(false);
    expect(focusLog.at(-1)).toBe(help);
    dispatchKey(document, "keydown", "Escape");
    expect(help.hidden).toBe(true);
    expect(focusLog.at(-1)).toBe(helpButton);
    expect(helpButton.getAttribute("aria-expanded")).toBe("false");
  });

  test("the help panel lists live bindings for every action in a group, with glyph labels", () => {
    updateSettings({
      keymap: { ...DEFAULT_SETTINGS.keymap, next: ["P"], prev: ["ARROWLEFT"] },
    });
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const help = requireNode<HTMLElement>(host, "#hud-help");
    const turnGroup = help.querySelector<HTMLElement>('[data-action="prev next"]');
    expect(turnGroup?.textContent).toContain("←");
    expect(turnGroup?.textContent).toContain("P");
    expect(turnGroup?.textContent).not.toContain("ARROWLEFT");
    const jumpGroup = help.querySelector<HTMLElement>('[data-action="reload first last"]');
    expect(jumpGroup?.textContent).toContain("R");
    expect(jumpGroup?.textContent).toContain("Home");
    expect(jumpGroup?.textContent).toContain("End");
  });

  test("click zones navigate and the middle pins the chrome", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const reader = requireNode(host, "#reader");
    dispatchClick(reader, { clientX: 900 });
    expect(active.navigations.at(-1)?.url).toBe(NEXT);

    dispatchClick(reader, { clientX: 100 });
    expect(active.navigations.at(-1)?.url).toBe(data.prevHref ?? "");

    dispatchClick(reader, { clientX: 500 });
    expect(document.body.classList.contains("hud-pinned")).toBe(true);
    dispatchClick(reader, { clientX: 500 });
    expect(document.body.classList.contains("hud-pinned")).toBe(false);
  });

  test("a tap on the middle hides the chrome and the next one brings it back", () => {
    active = harness();
    mountViewer(host, page(), active.ctx);
    const reader = requireNode(host, "#reader");
    const tap = (): void => {
      const down = new Event("pointerdown", { bubbles: true, cancelable: true });
      Object.assign(down, { pointerType: "touch", pointerId: 1, clientX: 500, clientY: 400 });
      reader.dispatchEvent(down);
      dispatchClick(reader, { clientX: 500 });
    };
    const hidden = (): boolean => document.body.classList.contains("no-cursor");

    expect(hidden()).toBe(false);
    tap();
    expect(hidden()).toBe(true);
    tap();
    expect(hidden()).toBe(false);
    expect(document.body.classList.contains("hud-pinned")).toBe(true);
  });

  test("spread mode loads the facing page and skips it when navigating", async () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "spread" });
    const companion = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
      prevHref: VIEWER,
      nextHref: NEXT_NEXT,
    });
    state.pages.set(NEXT, companion);

    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    await flushMicrotasks(12);

    const spread = requireNode<HTMLImageElement>(host, "#spread-img");
    expect(spread.hidden).toBe(false);
    expect(spread.getAttribute("src")).toBe(companion.imgSrc);
    expect(requireNode(host, "#img-wrap").classList.contains("is-single")).toBe(false);

    dispatchClick(requireNode(host, "#hud-next"));
    expect(active.navigations).toEqual([{ url: NEXT_NEXT, options: { replace: true } }]);
  });

  test("spread Previous from page 2 lands on page 1", async () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "spread" });
    const FIRST = "https://e-hentai.org/s/hash/123456-1";
    const first = page({
      viewerUrl: FIRST,
      pageNum: 1,
      counterText: "1 / 5",
      imgSrc: "https://img.example/pages/1.jpg",
      prevHref: null,
    });
    state.pages.set(FIRST, first);
    state.pages.set(
      NEXT,
      page({ viewerUrl: NEXT, pageNum: 3, counterText: "3 / 5", prevHref: VIEWER }),
    );

    active = harness();
    mountViewer(host, page(), active.ctx);
    await flushMicrotasks(12);

    dispatchClick(requireNode(host, "#hud-prev"));
    await flushMicrotasks(12);

    expect(state.toasts).toEqual([]);
    expect(active.navigations).toEqual([{ url: FIRST, options: { replace: true } }]);
  });

  test("a control inside the continuous stack keeps its own click", () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "continuous" });
    active = harness();
    mountViewer(host, page(), active.ctx);

    const continuous = requireNode<HTMLElement>(host, "#continuous");
    const button = document.createElement("button");
    button.type = "button";
    continuous.append(button);
    // Centre of the viewport: without the exclusion this click toggles the HUD.
    dispatchClick(button, { clientX: 500 });

    expect(active.navigations).toEqual([]);
    expect(state.toasts).toEqual([]);
    expect(document.body.classList.contains("hud-pinned")).toBe(false);
  });

  test("a failed facing page falls back to a single slot", async () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "spread" });
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    await flushMicrotasks(12);

    expect(requireNode<HTMLImageElement>(host, "#spread-img").hidden).toBe(true);
    expect(requireNode(host, "#img-wrap").classList.contains("is-single")).toBe(true);
  });

  test("a horizontal touch swipe navigates", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    const reader = requireNode(host, "#reader");

    const swipe = (from: number, to: number): void => {
      const down = new Event("pointerdown", { bubbles: true, cancelable: true });
      Object.assign(down, { pointerType: "touch", pointerId: 1, clientX: from, clientY: 400 });
      reader.dispatchEvent(down);

      const up = new Event("pointerup", { bubbles: true, cancelable: true });
      Object.assign(up, { pointerType: "touch", pointerId: 1, clientX: to, clientY: 400 });
      reader.dispatchEvent(up);
    };

    swipe(500, 400);
    expect(active.navigations.at(-1)?.url).toBe(NEXT);

    swipe(400, 500);
    expect(active.navigations.at(-1)?.url).toBe(data.prevHref ?? "");
  });

  test("continuous mode appends the next page, advances the counter and reloads the visible page", async () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "continuous" });
    const next = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
      nlToken: "888",
      prevHref: VIEWER,
      nextHref: null,
    });
    state.pages.set(NEXT, next);

    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const continuous = requireNode<HTMLElement>(host, "#continuous");
    expect(continuous.hidden).toBe(false);
    expect(requireNode<HTMLElement>(host, "#img-wrap").hidden).toBe(true);
    expect(continuous.querySelectorAll(".reader-page")).toHaveLength(1);
    const firstPage = continuous.querySelector(".reader-page");
    expect(firstPage?.classList.contains("is-loading")).toBe(true);
    const firstImage = continuous.querySelector<HTMLImageElement>(".reader-page-img");
    firstImage?.onload?.(new Event("load"));
    expect(firstPage?.classList.contains("is-loading")).toBe(false);
    expect(requireNode(host, "#main-img").hasAttribute("src")).toBe(false);
    expect(state.viewerCalls).toEqual([]);
    // At the first page of the stack there is nowhere to step back, even mid-gallery.
    expect(requireNode<HTMLButtonElement>(host, "#hud-prev").disabled).toBe(true);

    dispatchClick(requireNode(host, "#hud-next"));
    await flushMicrotasks(12);

    const images = [...host.querySelectorAll<HTMLImageElement>("#continuous .reader-page-img")];
    expect(images).toHaveLength(2);
    expect(host.querySelector("#hud-counter")?.textContent).toBe("3 / 5");
    expect(requireNode<HTMLButtonElement>(host, "#hud-prev").disabled).toBe(false);

    // R refreshes only the page currently in view, using that page's native token.
    dispatchKey(document, "keydown", "r");
    expect(images[1]?.getAttribute("src")).toContain("nl=888");
    expect(images[0]?.getAttribute("src")).not.toContain("nl=");
  });

  test("continuous HUD writes only the fields that changed", async () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "continuous" });
    const next = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
      fileInfo: parsePageFileInfo("2,345 KB :: 1200 x 800"),
      prevHref: VIEWER,
      nextHref: NEXT_NEXT,
    });
    state.pages.set(NEXT, next);

    active = harness();
    mountViewer(host, page(), active.ctx);

    const counter = requireNode<HTMLElement>(host, "#hud-counter");
    const fileInfo = requireNode<HTMLElement>(host, "#file-info");
    let counterWrites = 0;
    let fileInfoWrites = 0;
    let counterValue = counter.textContent;
    let fileInfoValue = fileInfo.textContent;
    Object.defineProperty(counter, "textContent", {
      configurable: true,
      get: () => counterValue,
      set: (value: string) => {
        counterWrites += 1;
        counterValue = value;
        counter.replaceChildren(value);
      },
    });
    Object.defineProperty(fileInfo, "textContent", {
      configurable: true,
      get: () => fileInfoValue,
      set: (value: string) => {
        fileInfoWrites += 1;
        fileInfoValue = value;
        fileInfo.replaceChildren(value);
      },
    });

    const disabledWrites = new Map<string, number>();
    for (const id of ["#hud-first", "#hud-prev", "#hud-next", "#hud-last"]) {
      const button = requireNode<HTMLButtonElement>(host, id);
      let disabled = button.disabled;
      disabledWrites.set(id, 0);
      Object.defineProperty(button, "disabled", {
        configurable: true,
        get: () => disabled,
        set: (value: boolean) => {
          disabledWrites.set(id, (disabledWrites.get(id) ?? 0) + 1);
          disabled = value;
        },
      });
    }

    dispatchClick(requireNode(host, "#hud-next"));
    await flushMicrotasks(16);

    // The append's onChange reports the same page and flags as the mounted frame, so only the
    // step to the new page writes: its counter/file info and the now-enabled Previous.
    expect(counterWrites).toBe(1);
    expect(fileInfoWrites).toBe(1);
    expect(disabledWrites.get("#hud-prev")).toBe(1);
    expect(disabledWrites.get("#hud-first")).toBe(0);
    expect(disabledWrites.get("#hud-next")).toBe(0);
    expect(disabledWrites.get("#hud-last")).toBe(0);
    expect(counter.textContent).toBe("3 / 5");
    expect(fileInfo.textContent).toBe(next.fileInfo.label);
    for (const id of ["#hud-first", "#hud-prev", "#hud-next", "#hud-last"]) {
      expect(requireNode<HTMLButtonElement>(host, id).disabled).toBe(false);
    }
  });

  test("an image failure shows the error panel and retries through the loader", async () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const img = requireNode<HTMLImageElement>(host, "#main-img");
    expect(typeof img.onerror).toBe("function");
    img.onerror?.(new Event("error"));
    await flushMicrotasks(12);

    const error = requireNode<HTMLElement>(host, "#img-error");
    expect(error.hidden).toBe(false);
    expect(host.querySelector("#img-error-text")?.textContent).toContain("2 / 5");
    expect(state.retryCalls).toHaveLength(1);

    // Retry cannot help without an `nl` token, so the panel always carries the native way out.
    const native = requireNode<HTMLAnchorElement>(host, "#img-error-native");
    expect(native.textContent).toBe("Open native page");
    expect(native.getAttribute("href")).toContain("eh_native=1");

    const fixed = page({ imgSrc: "https://img.example/pages/fixed.jpg" });
    state.retry = fixed;
    dispatchClick(requireNode(host, "#img-error-retry"));
    await flushMicrotasks(12);

    expect(requireNode<HTMLImageElement>(host, "#main-img").getAttribute("src")).toBe(fixed.imgSrc);
    expect(error.hidden).toBe(true);
  });

  test("Retry re-attempts the image when no nl page comes back", async () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const img = requireNode<HTMLImageElement>(host, "#main-img");
    img.onerror?.(new Event("error"));
    await flushMicrotasks(12);

    const error = requireNode<HTMLElement>(host, "#img-error");
    expect(error.hidden).toBe(false);

    // The loader has nothing to offer (no token, or the refetch failed): Retry must still act.
    state.retry = null;
    dispatchClick(requireNode(host, "#img-error-retry"));
    await flushMicrotasks(12);

    expect(error.hidden).toBe(true);
    expect(state.retryCalls).toHaveLength(2);
    expect(img.getAttribute("src")).toBe(data.imgSrc);
    expect(typeof img.onerror).toBe("function");
  });

  test("aborting the view flushes the reading position and tears down the shell", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    active.controller.abort();

    expect(liveLastPage(getLibraryEntry(GALLERY))?.num).toBe(2);
    // Released page images move to the hidden cache, so the shell may no longer hold them.
    const main = host.querySelector("#main-img");
    expect(main?.hasAttribute("src") ?? false).toBe(false);
    const spread = host.querySelector("#spread-img");
    expect(spread?.hasAttribute("src") ?? false).toBe(false);
    expect(state.prefetchCancels).toBe(1);
    expect(document.body.classList.contains("hud-pinned")).toBe(false);
  });

  test("the gallery link uses history when the reader came from the gallery", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, { ...active.ctx, fromGallery: true });

    dispatchClick(requireNode(host, "#hud-gallery"));

    expect(historyBacks).toBe(1);
    expect(active.navigations).toEqual([]);
  });

  test("leaving at a deep page anchors the gallery on that page", () => {
    const data = page({
      pageNum: 200,
      counterText: "200 / 300",
      totalPages: 300,
      viewerUrl: "https://e-hentai.org/s/hash/123456-200",
    });
    active = harness();
    mountViewer(host, data, { ...active.ctx, fromGallery: true });

    dispatchClick(requireNode(host, "#hud-gallery"));

    expect(historyBacks).toBe(1);
    expect(active.navigations).toEqual([]);
    expect(takeGalleryAnchor(GALLERY)).toEqual({ kind: "reader-exit", pageNum: 200 });
  });

  test("leaving without a gallery behind it anchors the gallery it opens", () => {
    const data = page({
      pageNum: 200,
      counterText: "200 / 300",
      totalPages: 300,
      viewerUrl: "https://e-hentai.org/s/hash/123456-200",
    });
    active = harness();
    mountViewer(host, data, active.ctx);

    dispatchClick(requireNode(host, "#hud-gallery"));

    expect(historyBacks).toBe(0);
    expect(active.navigations).toEqual([{ url: GALLERY, options: undefined }]);
    expect(takeGalleryAnchor(GALLERY)).toEqual({ kind: "reader-exit", pageNum: 200 });
  });

  test("leaving with no gallery link sets no anchor", () => {
    const data = page({ galleryHref: null });
    active = harness();
    mountViewer(host, data, active.ctx);

    dispatchClick(requireNode(host, "#hud-gallery"));

    expect(historyBacks).toBe(0);
    expect(active.navigations).toEqual([]);
    expect(takeGalleryAnchor(GALLERY)).toBeNull();
  });

  test("settings changes repaint the reader layout", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    updateSetting("fitHeight", false);
    expect(document.body.classList.contains("fit-w")).toBe(true);

    updateSetting("readerMode", "spread");
    expect(document.body.classList.contains("reader-spread")).toBe(true);
    expect(requireNode<HTMLElement>(host, "#img-wrap").hidden).toBe(false);
  });

  test("deep zoom upgrades both visible spread pages to their originals", async () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "spread" });
    const data = page();
    const companion = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
      originalHref: "https://img.example/original/3.png",
      prevHref: VIEWER,
      nextHref: NEXT_NEXT,
    });
    state.pages.set(NEXT, companion);

    active = harness();
    mountViewer(host, data, active.ctx);
    await flushMicrotasks(12);

    const images = [
      requireNode<HTMLImageElement>(host, "#main-img"),
      requireNode<HTMLImageElement>(host, "#spread-img"),
    ];
    for (const img of images) {
      Object.defineProperty(img, "clientHeight", { value: 400, configurable: true });
      Object.defineProperty(img, "naturalHeight", { value: 1200, configurable: true });
      Object.defineProperty(img, "naturalWidth", { value: 800, configurable: true });
    }

    // The served copy runs out at 1200 / 400 = 3; past that the controller asks for originals.
    for (let step = 0; step < 21; step++) {
      dispatchKey(document, "keydown", "=", { ctrlKey: true });
    }

    expect(TestProbeImage.instances).toHaveLength(2);
    for (const probe of TestProbeImage.instances) {
      probe.onload?.(new Event("load"));
    }

    expect(images.map((img) => img.getAttribute("src"))).toEqual([
      data.originalHref,
      companion.originalHref,
    ]);
  });

  test("continuous deep zoom upgrades the visible stack page", async () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "continuous" });
    const data = page();
    const next = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
      originalHref: "https://img.example/original/3.png",
      prevHref: VIEWER,
      nextHref: null,
    });
    state.pages.set(NEXT, next);

    active = harness();
    mountViewer(host, data, active.ctx);
    dispatchClick(requireNode(host, "#hud-next"));
    await flushMicrotasks(12);

    const images = [...host.querySelectorAll<HTMLImageElement>("#continuous .reader-page-img")];
    const img = images[1];
    if (img === undefined) {
      throw new Error("expected the appended page image");
    }
    Object.defineProperty(img, "clientHeight", { value: 400, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 1200, configurable: true });
    Object.defineProperty(img, "naturalWidth", { value: 800, configurable: true });

    for (let step = 0; step < 21; step++) {
      dispatchKey(document, "keydown", "=", { ctrlKey: true });
    }

    expect(TestProbeImage.instances).toHaveLength(1);
    TestProbeImage.instances[0]?.onload?.(new Event("load"));
    expect(img.getAttribute("src")).toBe(next.originalHref);
  });

  test("a failed continuous page offers retry and leaves Next enabled", async () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "continuous" });
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    dispatchClick(requireNode(host, "#hud-next"));
    await flushMicrotasks(12);

    const retry = requireNode<HTMLButtonElement>(
      host,
      "#continuous .continuous-status .infinite-retry",
    );
    expect(retry.hidden).toBe(false);
    expect(requireNode<HTMLButtonElement>(host, "#hud-next").disabled).toBe(false);
    expect(state.toasts).not.toContain("Last page");
    expect(host.querySelectorAll("#continuous .reader-page")).toHaveLength(1);

    state.pages.set(
      NEXT,
      page({
        viewerUrl: NEXT,
        pageNum: 3,
        counterText: "3 / 5",
        imgSrc: "https://img.example/pages/3.jpg",
        prevHref: VIEWER,
        nextHref: null,
      }),
    );
    retry.click();
    await flushMicrotasks(12);

    expect(host.querySelectorAll("#continuous .reader-page")).toHaveLength(2);
    expect(retry.hidden).toBe(true);
  });

  test("spread Next at the trailing edge reports the edge instead of re-opening the displayed page", async () => {
    updateSettings({ ...DEFAULT_SETTINGS, readerMode: "spread" });
    const companion = page({
      viewerUrl: NEXT,
      pageNum: 3,
      counterText: "3 / 5",
      imgSrc: "https://img.example/pages/3.jpg",
      prevHref: VIEWER,
      nextHref: null,
    });
    state.pages.set(NEXT, companion);

    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    await flushMicrotasks(12);

    expect(requireNode<HTMLButtonElement>(host, "#hud-next").disabled).toBe(true);

    dispatchKey(document, "keydown", "ArrowRight");
    dispatchClick(requireNode(host, "#reader"), { clientX: 900 });
    await flushMicrotasks(12);

    expect(active.navigations).toEqual([]);
    expect(state.toasts).toEqual(["Last page", "Last page"]);
  });

  test("Space at the document edges scrolls only and never turns the page", () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    state.toasts.length = 0;

    // The test viewport is 800px of a 2000px document; 1200 puts the page at its bottom.
    Object.defineProperty(window, "scrollY", { value: 1200, configurable: true });
    dispatchKey(document, "keydown", " ");
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    dispatchKey(document, "keydown", " ", { shiftKey: true });

    expect(active.navigations).toEqual([]);
    expect(state.toasts).toEqual([]);
  });

  test("G opens Go to page and jumps through one gallery fetch", async () => {
    state.documentResponse = galleryResponse;
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    await settleWarm();

    const counter = requireNode<HTMLButtonElement>(host, "#hud-counter");
    expect(counter.getAttribute("aria-label")).toBe("Go to page. Page 2 / 5");

    dispatchKey(document, "keydown", "G");
    expect(counter.hidden).toBe(true);
    const input = jumpInput();
    expect(input.value).toBe("2");

    await submitJump("3");
    expect(active.navigations.map((entry) => entry.url)).toEqual([
      "https://e-hentai.org/s/spr0/123456-3",
    ]);
    expect(state.documentCalls).toEqual([GALLERY]);
    expect(host.querySelector("form.page-jump-edit")).toBeNull();
    expect(counter.hidden).toBe(false);
  });

  test("clicking the counter opens Go to page; a second jump reuses the session cache", async () => {
    state.documentResponse = galleryResponse;
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    await settleWarm();

    dispatchClick(requireNode(host, "#hud-counter"));
    expect(jumpInput().value).toBe("2");
    await submitJump("1");
    expect(active.navigations.map((entry) => entry.url)).toEqual([
      "https://e-hentai.org/s/spr0/123456-1",
    ]);

    dispatchKey(document, "keydown", "G");
    await submitJump("3");
    expect(active.navigations.map((entry) => entry.url)).toEqual([
      "https://e-hentai.org/s/spr0/123456-1",
      "https://e-hentai.org/s/spr0/123456-3",
    ]);
    expect(state.documentCalls).toEqual([GALLERY]);
  });

  test("the thumbnail rail warms on mount, paints without a jump, and navigates through it", async () => {
    state.documentResponse = galleryResponse;
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    const rail = requireNode<HTMLElement>(host, "#thumb-rail");
    expect(rail.hidden).toBe(true);

    await settleWarm();
    expect(rail.hidden).toBe(false);
    expect(active.navigations).toEqual([]);
    expect(state.documentCalls).toEqual([GALLERY]);

    const tiles = [...rail.querySelectorAll<HTMLAnchorElement>("a.thumb")];
    expect(tiles.length).toBeGreaterThan(0);
    // The mock navigate does not remount, so the rail still marks the mounted page.
    const current = tiles.filter((tile) => tile.getAttribute("aria-current") === "page");
    expect(current.map((tile) => tile.getAttribute("aria-label"))).toEqual(["Page 2"]);

    dispatchClick(requireNode<HTMLAnchorElement>(rail, 'a.thumb[aria-label="Page 1"]'));
    expect(active.navigations.map((entry) => entry.url)).toEqual([
      "https://e-hentai.org/s/spr0/123456-1",
    ]);
    expect(state.documentCalls).toEqual([GALLERY]);
  });

  test("a failed mount warm leaves the rail hidden and throws nothing", async () => {
    state.documentResponse = () => Promise.reject(new Error("offline"));
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    await flushMicrotasks(12);
    await Bun.sleep(0);
    await flushMicrotasks(8);
    const rail = requireNode<HTMLElement>(host, "#thumb-rail");
    expect(rail.hidden).toBe(true);
    expect(rail.children).toHaveLength(0);
    expect(active.navigations).toEqual([]);
    expect(state.documentCalls).toEqual([GALLERY]);
  });

  test("tearing down before the warm resolves never paints the rail", async () => {
    let resolveGallery: (value: { doc: Document; url: string }) => void = () => undefined;
    state.documentResponse = () =>
      new Promise<{ doc: Document; url: string }>((resolve) => {
        resolveGallery = resolve;
      });
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    const rail = requireNode<HTMLElement>(host, "#thumb-rail");

    active.controller.abort();
    resolveGallery({ doc: await loadFixture("gallery.html"), url: GALLERY });
    await flushMicrotasks(12);
    await Bun.sleep(0);
    await flushMicrotasks(8);

    expect(rail.hidden).toBe(true);
    expect(rail.children).toHaveLength(0);
    expect(state.documentCalls).toEqual([GALLERY]);
  });

  test("a remount paints the rail from the warm cache without a second fetch", async () => {
    state.documentResponse = galleryResponse;
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    await settleWarm();
    expect(state.documentCalls).toEqual([GALLERY]);

    active.controller.abort();
    active = harness();
    mountViewer(host, data, active.ctx);
    const rail = requireNode<HTMLElement>(host, "#thumb-rail");
    // The warm cache paints on mount itself, before any new fetch could land.
    expect(rail.hidden).toBe(false);

    await flushMicrotasks(8);
    await Bun.sleep(0);
    await flushMicrotasks(8);
    expect(state.documentCalls).toEqual([GALLERY]);
    expect(rail.querySelectorAll("a.thumb").length).toBeGreaterThan(0);
  });

  test("out-of-range and non-numeric jumps keep the editor open and fetch nothing", async () => {
    state.documentResponse = galleryResponse;
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);
    await settleWarm();

    dispatchKey(document, "keydown", "G");
    await submitJump("99");
    expect(host.querySelector(".page-jump-error")?.textContent).toContain("between 1 and 5");
    expect(jumpInput().getAttribute("aria-invalid")).toBe("true");
    await submitJump("abc");
    expect(host.querySelector(".page-jump-error")?.textContent).toContain("between 1 and 5");
    expect(active.navigations).toEqual([]);
    // The one call is the mount warm; the rejected jumps fetch nothing.
    expect(state.documentCalls).toEqual([GALLERY]);
  });

  test("a failed gallery fetch names the failure and a retry still jumps", async () => {
    state.documentResponse = () => Promise.reject(new Error("offline"));
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    dispatchKey(document, "keydown", "G");
    await submitJump("3");
    expect(host.querySelector(".page-jump-error")?.textContent).toContain("Could not load");
    expect(active.navigations).toEqual([]);

    state.documentResponse = galleryResponse;
    await submitJump("3");
    expect(active.navigations.map((entry) => entry.url)).toEqual([
      "https://e-hentai.org/s/spr0/123456-3",
    ]);
    // Mount warm, failed jump, successful retry: the warm failure stays silent and cold.
    expect(state.documentCalls).toEqual([GALLERY, GALLERY, GALLERY]);
  });

  test("a blur while a jump is in flight does not cancel the editor", async () => {
    // Real browsers fire `focusout` (null target) when submit disables the focused field.
    // Cancelling on that blur detached the form before the fetch settled, so a failure path
    // then wrote its error into a node nobody could see.
    let resolveGallery: (value: { doc: Document; url: string }) => void = () => undefined;
    state.documentResponse = () =>
      new Promise<{ doc: Document; url: string }>((resolve) => {
        resolveGallery = resolve;
      });
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    dispatchKey(document, "keydown", "G");
    jumpInput().value = "3";
    jumpEdit().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const blur = new Event("focusout", { bubbles: true });
    Object.defineProperty(blur, "relatedTarget", { value: null });
    jumpInput().dispatchEvent(blur);
    expect(host.querySelector("form.page-jump-edit")).not.toBeNull();

    resolveGallery({ doc: await loadFixture("gallery.html"), url: GALLERY });
    await flushMicrotasks(8);
    expect(active.navigations.map((entry) => entry.url)).toEqual([
      "https://e-hentai.org/s/spr0/123456-3",
    ]);
  });

  test("Escape in the jump field closes the editor without leaving the reader", async () => {
    const data = page();
    active = harness();
    mountViewer(host, data, active.ctx);

    dispatchKey(document, "keydown", "G");
    const input = jumpInput();
    const escape = new Event("keydown", { bubbles: true, cancelable: true });
    Object.defineProperty(escape, "key", { value: "Escape" });
    input.dispatchEvent(escape);
    await flushMicrotasks(4);

    expect(host.querySelector("form.page-jump-edit")).toBeNull();
    expect(requireNode<HTMLButtonElement>(host, "#hud-counter").hidden).toBe(false);
    expect(active.navigations).toEqual([]);
  });
});
