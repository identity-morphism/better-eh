import { afterEach, describe, expect, test } from "bun:test";

import type {
  Prefetcher,
  PrefetcherClock,
  PrefetchSlot,
  PreloadedImage,
} from "../../src/fetch/prefetch";
import { createPrefetcher, pageImageBytes, PREFETCH_IDLE_MS } from "../../src/fetch/prefetch";
import { clearEventLog, recentEvents } from "../../src/log";
import { parsePageFileInfo } from "../../src/parse/viewer";
import { RateLimitedError, RequestPurgedError } from "../../src/transport/errors";
import type { RetryWithNlOptions, ViewerPageOptions } from "../../src/transport/loader";
import type { PageData } from "../../src/types";
import { flushMicrotasks } from "../ui/async";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

interface ViewerCall {
  url: string;
  priority: string;
  cancel: boolean;
  signal: AbortSignal | undefined;
}

/** A deterministic clock: `advance` runs every timer that became due, in order. */
class FakeClock implements PrefetcherClock {
  private nextHandle = 0;
  private current = 0;
  private readonly timers = new Map<number, { at: number; callback: () => void }>();

  setTimeout(callback: () => void, delayMs: number): number {
    const handle = ++this.nextHandle;
    this.timers.set(handle, { at: this.current + delayMs, callback });
    return handle;
  }

  clearTimeout(handle: number): void {
    this.timers.delete(handle);
  }

  advance(ms: number): void {
    this.current += ms;
    for (;;) {
      let dueHandle: number | undefined;
      let dueAt = Number.POSITIVE_INFINITY;
      for (const [handle, timer] of this.timers) {
        if (timer.at <= this.current && timer.at < dueAt) {
          dueAt = timer.at;
          dueHandle = handle;
        }
      }
      if (dueHandle === undefined) {
        return;
      }
      const due = this.timers.get(dueHandle);
      this.timers.delete(dueHandle);
      due?.callback();
    }
  }

  get pending(): number {
    return this.timers.size;
  }
}

class FakeImage implements PreloadedImage {
  readonly src: string;
  complete = false;
  naturalWidth = 0;
  isConnected = false;
  private listeners: Record<"load" | "error", Array<() => void>> = { load: [], error: [] };

  constructor(src: string) {
    this.src = src;
  }

  addEventListener(
    type: "load" | "error",
    listener: () => void,
    _options?: { once?: boolean },
  ): void {
    this.listeners[type].push(listener);
  }

  fire(type: "load" | "error" = "error"): void {
    if (type === "load") {
      this.complete = true;
      this.naturalWidth = 800;
    }
    const listeners = this.listeners[type];
    this.listeners[type] = [];
    for (const listener of listeners) {
      listener();
    }
  }
}

interface ImageSink {
  readonly preloaded: FakeImage[];
  preloadImage(src: string): FakeImage;
}

function imageSink(): ImageSink {
  const preloaded: FakeImage[] = [];
  return {
    preloaded,
    preloadImage: (src) => {
      const image = new FakeImage(src);
      preloaded.push(image);
      return image;
    },
  };
}

/** A synthetic viewer chain with recorded starts and controllable gates/failures. */
class FakePages {
  readonly calls: ViewerCall[] = [];
  readonly started: string[] = [];
  readonly fileInfo = new Map<number, string>();
  private readonly name: string;
  private readonly total: number;
  private readonly gallery: number;
  private readonly gates = new Map<number, Deferred<PageData>>();
  private readonly failures = new Map<number, Error>();
  private active = 0;
  private highest = 0;

  get inFlight(): number {
    return this.active;
  }

  get maxInFlight(): number {
    return this.highest;
  }

  constructor(name: string, total: number) {
    this.name = name;
    this.total = total;
    this.gallery = 1000 + name.length;
  }

  urls(index: number): string {
    return `https://e.test/${this.name}/s/hash/${this.gallery}-${index}`;
  }

  image(index: number): string {
    return `https://img.test/${this.name}/${index}.jpg`;
  }

  index(url: string): number {
    const match = /-(\d+)(?:\?|$)/.exec(url);
    return match ? Number.parseInt(match[1] ?? "0", 10) : 0;
  }

  page(index: number, imgSrc = this.image(index)): PageData {
    return {
      viewerUrl: this.urls(index),
      pageNum: index,
      counterText: `${index} / ${this.total}`,
      totalPages: this.total,
      galleryTitle: { leading: [], primary: "Warm Title", secondary: null, trailing: [] },
      imgSrc,
      originalHref: null,
      nextHref: index < this.total ? this.urls(index + 1) : null,
      prevHref: index > 1 ? this.urls(index - 1) : null,
      fileInfo: parsePageFileInfo(this.fileInfo.get(index) ?? ""),
      galleryHref: `https://e.test/g/${this.gallery}/abc/`,
      nlToken: null,
      firstHref: null,
      lastHref: null,
      forumHref: null,
      searchHref: null,
    };
  }

  viewerPage = (url: string, options: ViewerPageOptions): Promise<PageData> => {
    this.calls.push({
      url,
      priority: options.priority ?? "background",
      cancel: options.cancel === true,
      signal: options.signal,
    });
    this.started.push(url);

    this.active += 1;
    this.highest = Math.max(this.highest, this.active);
    const settle = (): void => {
      this.active -= 1;
    };

    const index = this.index(url);
    const failure = this.failures.get(index);
    if (failure !== undefined) {
      return Promise.reject(failure).finally(settle);
    }

    const held = this.gates.get(index);
    if (held === undefined) {
      return Promise.resolve(this.page(index)).finally(settle);
    }

    const { promise, resolve, reject } = Promise.withResolvers<PageData>();
    const signal = options.signal;
    const onAbort = (): void => {
      signal?.removeEventListener("abort", onAbort);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    if (signal?.aborted) {
      onAbort();
      return promise.finally(settle);
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    held.promise.then(
      (value) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal?.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
    return promise.finally(settle);
  };

  gate(index: number): void {
    this.gates.set(index, Promise.withResolvers<PageData>());
  }

  release(index: number): void {
    const held = this.gates.get(index);
    if (held === undefined) {
      return;
    }
    this.gates.delete(index);
    held.resolve(this.page(index));
  }

  releaseAll(): void {
    for (const [index, held] of this.gates) {
      held.resolve(this.page(index));
    }
    this.gates.clear();
  }

  fail(index: number, error: Error): void {
    this.failures.set(index, error);
  }
}

interface Controls {
  activeCount: number;
  concurrency: number;
  prefetchCount: number;
  byteBudget: number;
  imageCached?: (src: string) => boolean;
  retryResult: PageData | null;
  saveData: boolean;
  hidden: boolean;
}

interface Rig {
  readonly pages: FakePages;
  readonly clock: FakeClock;
  readonly images: ImageSink;
  readonly controls: Controls;
  readonly retries: PageData[];
  readonly retryOptions: Array<RetryWithNlOptions | undefined>;
  readonly prefetcher: Prefetcher;
  /** Fire every registered visible transition, as the tab becoming visible would. */
  fireVisible(): void;
}

const rigs: Rig[] = [];

/** One prefetcher wired only to fakes; no global fetch, loader, queue or parser is involved. */
function createRig(name: string, total: number, depth = 1): Rig {
  const pages = new FakePages(name, total);
  const clock = new FakeClock();
  const images = imageSink();
  const retries: PageData[] = [];
  const retryOptions: Array<RetryWithNlOptions | undefined> = [];
  const controls: Controls = {
    activeCount: 0,
    concurrency: 2,
    prefetchCount: depth,
    byteBudget: Number.POSITIVE_INFINITY,
    retryResult: null,
    saveData: false,
    hidden: false,
  };
  const visibleCallbacks = new Set<() => void>();

  const prefetcher = createPrefetcher({
    viewerPage: pages.viewerPage,
    preloadImage: (src) => images.preloadImage(src),
    retryWithNl: (page, options) => {
      retries.push(page);
      retryOptions.push(options);
      return Promise.resolve(controls.retryResult);
    },
    hasSpareSlot: () => controls.activeCount < controls.concurrency - 1,
    prefetchCount: () => controls.prefetchCount,
    byteBudget: () => controls.byteBudget,
    imageCached: (src) => controls.imageCached?.(src) ?? false,
    saveData: () => controls.saveData,
    clock,
    hidden: () => controls.hidden,
    onVisible: (callback) => {
      visibleCallbacks.add(callback);
      return () => {
        visibleCallbacks.delete(callback);
      };
    },
  });

  const rig: Rig = {
    pages,
    clock,
    images,
    controls,
    retries,
    retryOptions,
    prefetcher,
    fireVisible: () => {
      for (const callback of [...visibleCallbacks]) {
        callback();
      }
    },
  };
  rigs.push(rig);
  return rig;
}

function startedIndices(pages: FakePages): number[] {
  return pages.started.map((url) => pages.index(url));
}

afterEach(() => {
  for (const rig of rigs) {
    rig.prefetcher.cancel();
    rig.pages.releaseAll();
  }
  rigs.length = 0;
});

describe("prefetch scheduling", () => {
  test("skips warming entirely on a metered connection", async () => {
    const rig = createRig("metered", 3, 1);
    rig.controls.saveData = true;

    rig.prefetcher.warm(rig.pages.page(2));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(2);

    expect(rig.pages.calls).toEqual([]);
    expect(rig.images.preloaded).toEqual([]);
  });

  test("defers warming while hidden and resumes when the tab becomes visible", async () => {
    const rig = createRig("hidden-tab", 5, 1);
    rig.controls.hidden = true;

    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(2);

    // The idle delay elapsed, but a hidden tab warms nothing.
    expect(rig.pages.calls).toEqual([]);

    rig.controls.hidden = false;
    rig.fireVisible();
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages).sort((a, b) => a - b)).toEqual([2, 4]);
  });

  test("idle debounce issues nothing before the delay and warms after it", async () => {
    const rig = createRig("debounce", 5, 1);

    rig.prefetcher.warm(rig.pages.page(3));
    expect(rig.pages.calls).toEqual([]);
    expect(rig.clock.pending).toBe(1);

    rig.clock.advance(PREFETCH_IDLE_MS - 1);
    expect(rig.pages.calls).toEqual([]);

    rig.clock.advance(1);
    await flushMicrotasks(500);

    const started = startedIndices(rig.pages);
    expect(started.filter((page) => page > 3)).toEqual([4]);
    expect(started.filter((page) => page < 3)).toEqual([2]);
    expect(started.sort((a, b) => a - b)).toEqual([2, 4]);
    expect(rig.pages.maxInFlight).toBe(1);
    expect(rig.pages.calls[0]).toMatchObject({
      priority: "prefetch",
      cancel: true,
    });
    expect(rig.pages.calls[0]?.signal?.aborted).toBe(false);
    expect(rig.images.preloaded.map((image) => image.src).sort()).toEqual([
      rig.pages.image(2),
      rig.pages.image(4),
    ]);
  });

  test("publishes the window and each image's download state", async () => {
    const rig = createRig("state", 4, 1);
    const frames: PrefetchSlot[][] = [];
    const unsubscribe = rig.prefetcher.subscribe((slots) => {
      frames.push([...slots]);
    });

    rig.prefetcher.warm(rig.pages.page(2));
    expect(rig.prefetcher.slots().map((slot) => [slot.offset, slot.image])).toEqual([
      [0, "current"],
    ]);

    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(
      rig.prefetcher.slots().map((slot) => [slot.offset, slot.page?.pageNum, slot.image]),
    ).toEqual([
      [0, 2, "current"],
      [-1, 1, "loading"],
      [1, 3, "loading"],
    ]);

    const ahead = rig.images.preloaded.find((image) => image.src === rig.pages.image(3));
    if (ahead === undefined) {
      throw new Error("the forward image was never preloaded");
    }
    ahead.fire("load");
    expect(rig.prefetcher.slots().find((slot) => slot.offset === 1)?.image).toBe("ready");

    const behind = rig.images.preloaded.find((image) => image.src === rig.pages.image(1));
    if (behind === undefined) {
      throw new Error("the backward image was never preloaded");
    }
    const fixed = "https://img.test/nl/fixed-state.jpg";
    rig.controls.retryResult = { ...rig.pages.page(1), imgSrc: fixed };
    behind.fire("error");
    await flushMicrotasks(50);

    const retried = rig.prefetcher.slots().find((slot) => slot.offset === -1);
    expect(retried?.src).toBe(fixed);
    expect(retried?.image).toBe("loading");

    const replacement = rig.images.preloaded.find((image) => image.src === fixed);
    if (replacement === undefined) {
      throw new Error("the retried image was never preloaded");
    }
    replacement.fire("load");
    expect(rig.prefetcher.slots().find((slot) => slot.offset === -1)?.image).toBe("ready");
    expect(frames.length).toBeGreaterThan(3);

    unsubscribe();
    const count = frames.length;
    rig.prefetcher.warm(rig.pages.page(3));
    expect(frames.length).toBe(count);
  });

  test("a burst of navigation warms only the page it settles on", async () => {
    const rig = createRig("burst", 6, 1);

    for (const page of [1, 2, 3, 4, 5]) {
      rig.prefetcher.warm(rig.pages.page(page));
    }
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    // The burst stepped forward the whole way, so only the leading side warms.
    expect(startedIndices(rig.pages).sort()).toEqual([6]);
    expect(rig.pages.calls).toHaveLength(1);
  });

  test("a forward step warms only ahead", async () => {
    const rig = createRig("asymmetric", 6, 2);

    // A forward step into page 3: the trailing side drops to zero.
    rig.prefetcher.warm(rig.pages.page(2));
    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages)).toEqual([4, 5]);
    expect(rig.images.preloaded.map((image) => image.src).sort()).toEqual([
      rig.pages.image(4),
      rig.pages.image(5),
    ]);
    expect(rig.prefetcher.slots().map((slot) => slot.offset)).toEqual([0, 1, 2]);
  });

  test("stops at the window byte budget and marks the skipped pages", async () => {
    const rig = createRig("budget", 6, 2);
    rig.controls.byteBudget = 3 * 1024 * 1024;
    rig.pages.fileInfo.set(4, "2048 KB");
    rig.pages.fileInfo.set(5, "2048 KB");

    rig.prefetcher.warm(rig.pages.page(2));
    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    // Page 5 is fetched to learn its size, then skipped before its image is requested.
    expect(startedIndices(rig.pages)).toEqual([4, 5]);
    expect(rig.prefetcher.slots().map((slot) => [slot.offset, slot.image])).toEqual([
      [0, "current"],
      [1, "loading"],
      [2, "skipped"],
    ]);
    expect(rig.prefetcher.slots()[2]?.page).toBeNull();
    expect(rig.images.preloaded.map((image) => image.src)).toEqual([rig.pages.image(4)]);
  });

  test("a cached image spends no byte budget", async () => {
    const rig = createRig("cached-budget", 6, 2);
    rig.controls.byteBudget = 3 * 1024 * 1024;
    rig.pages.fileInfo.set(4, "2048 KB");
    rig.pages.fileInfo.set(5, "2048 KB");
    rig.controls.imageCached = (src) => src === rig.pages.image(5);

    rig.prefetcher.warm(rig.pages.page(2));
    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages)).toEqual([4, 5]);
    expect(rig.prefetcher.slots().map((slot) => [slot.offset, slot.image])).toEqual([
      [0, "current"],
      [1, "loading"],
      [2, "loading"],
    ]);
    expect(rig.images.preloaded.map((image) => image.src).sort()).toEqual([
      rig.pages.image(4),
      rig.pages.image(5),
    ]);
  });

  test("the nearest page is warmed even when it alone exceeds the budget", async () => {
    const rig = createRig("budget-nearest", 6, 2);
    rig.controls.byteBudget = 3 * 1024 * 1024;
    rig.pages.fileInfo.set(4, "4096 KB");
    rig.pages.fileInfo.set(5, "2048 KB");

    rig.prefetcher.warm(rig.pages.page(2));
    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(rig.prefetcher.slots().map((slot) => [slot.offset, slot.image])).toEqual([
      [0, "current"],
      [1, "loading"],
      [2, "skipped"],
    ]);
    expect(rig.images.preloaded.map((image) => image.src)).toEqual([rig.pages.image(4)]);
  });

  test("a cached deeper page is admitted even after the budget is exceeded", async () => {
    const rig = createRig("budget-cached", 6, 2);
    rig.controls.byteBudget = 3 * 1024 * 1024;
    rig.pages.fileInfo.set(4, "4096 KB");
    rig.pages.fileInfo.set(5, "4096 KB");
    rig.controls.imageCached = (src) => src === rig.pages.image(5);

    rig.prefetcher.warm(rig.pages.page(2));
    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(rig.prefetcher.slots().map((slot) => [slot.offset, slot.image])).toEqual([
      [0, "current"],
      [1, "loading"],
      [2, "loading"],
    ]);
  });

  test("depth 0 warms nothing at all", async () => {
    const rig = createRig("zero", 6, 0);

    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(300);
    await flushMicrotasks(500);

    expect(rig.pages.calls).toEqual([]);
    expect(rig.pages.started).toEqual([]);
    expect(rig.images.preloaded).toEqual([]);
    expect(rig.clock.pending).toBe(0);
  });

  test("each direction walks nearest-first and stops at the ends", async () => {
    const forward = createRig("ends", 6, 10);

    forward.prefetcher.warm(forward.pages.page(1));
    forward.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(forward.pages)).toEqual([2, 3, 4, 5, 6]);
    expect(forward.images.preloaded.map((image) => image.src).sort()).toEqual(
      [2, 3, 4, 5, 6].map((page) => forward.pages.image(page)),
    );

    const backward = createRig("ends-back", 6, 10);

    backward.prefetcher.warm(backward.pages.page(6));
    backward.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(backward.pages)).toEqual([5, 4, 3, 2, 1]);
    expect(backward.images.preloaded.map((image) => image.src).sort()).toEqual(
      [1, 2, 3, 4, 5].map((page) => backward.pages.image(page)),
    );
  });

  test("one request at a time: the backward walk waits for the forward request", async () => {
    const rig = createRig("serial", 6, 2);
    rig.pages.gate(4);

    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages)).toEqual([4]);
    expect(rig.pages.inFlight).toBe(1);
    await flushMicrotasks(500);
    expect(startedIndices(rig.pages)).toEqual([4]);

    rig.pages.release(4);
    await flushMicrotasks(500);

    // The chain releases the queued walks only after page 4 settles. Both directions then finish
    // in their own nearest-first order without ever overlapping.
    const started = startedIndices(rig.pages);
    expect(started.filter((page) => page >= 4)).toEqual([4, 5]);
    expect(started.filter((page) => page <= 2)).toEqual([2, 1]);
    expect(started.sort((a, b) => a - b)).toEqual([1, 2, 4, 5]);
    expect(rig.pages.maxInFlight).toBe(1);
  });

  test("a warm leaves one queue slot free", async () => {
    const rig = createRig("reserve", 6, 1);
    rig.controls.activeCount = rig.controls.concurrency - 1;

    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);
    expect(rig.pages.calls).toEqual([]);

    rig.controls.activeCount = 0;
    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(rig.pages.calls.length).toBeGreaterThan(0);
  });

  test("cancel aborts its own signal and stops the chain", async () => {
    const rig = createRig("cancel", 6, 2);
    rig.pages.gate(2);

    rig.prefetcher.warm(rig.pages.page(1));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages)).toEqual([2]);
    expect(rig.pages.inFlight).toBe(1);
    const call = rig.pages.calls[0];

    rig.prefetcher.cancel();
    expect(call?.signal?.aborted).toBe(true);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages)).toEqual([2]);
    expect(rig.images.preloaded).toEqual([]);

    rig.pages.release(2);
    await flushMicrotasks(500);
    expect(startedIndices(rig.pages)).toEqual([2]);
  });

  test("a throttle stops both directions instead of finishing the depth", async () => {
    const rig = createRig("limit", 10, 2);
    rig.pages.fail(4, new RateLimitedError("slow down"));

    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages)).toEqual([4]);
    expect(rig.images.preloaded).toEqual([]);
    expect(rig.clock.pending).toBe(0);
  });

  test("an image adopted by the reader does not run the prefetch retry ladder", async () => {
    const rig = createRig("adopted", 6, 1);
    rig.controls.imageCached = () => false;

    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    const ahead = rig.images.preloaded.find((image) => image.src === rig.pages.image(4));
    if (ahead === undefined) {
      throw new Error("the forward image was never preloaded");
    }
    // The reader moved the element into the page and removed it from the prefetch cache.
    ahead.isConnected = true;
    ahead.fire("error");
    await flushMicrotasks(50);

    expect(rig.retries).toEqual([]);
    expect(rig.prefetcher.slots().find((slot) => slot.offset === 1)?.image).toBe("loading");
  });

  test("a failed warmed image retries once through the no-limit path", async () => {
    const rig = createRig("nl", 6, 1);
    // A failed preload drops its cache entry and leaves the preload container, like production.
    rig.controls.imageCached = () => false;

    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    const original = rig.pages.image(4);
    const failed = rig.images.preloaded.find((image) => image.src === original);
    if (failed === undefined) {
      throw new Error("the warmed image was never preloaded");
    }

    const fixed = "https://img.test/nl/fixed.jpg";
    rig.controls.retryResult = { ...rig.pages.page(4), imgSrc: fixed };
    failed.fire();
    await flushMicrotasks(500);

    expect(rig.retries).toHaveLength(1);
    expect(rig.retries[0]?.imgSrc).toBe(original);
    expect(rig.retryOptions[0]).toMatchObject({ priority: "prefetch" });
    expect(rig.images.preloaded.map((image) => image.src)).toContain(fixed);
  });

  test("a backward step warms only behind", async () => {
    const rig = createRig("step-back", 6, 2);

    rig.prefetcher.warm(rig.pages.page(4));
    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages)).toEqual([2, 1]);
  });

  test("a remount on the same page keeps the last step", async () => {
    const rig = createRig("remount", 6, 2);

    rig.prefetcher.warm(rig.pages.page(2));
    rig.prefetcher.warm(rig.pages.page(3));
    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages)).toEqual([4, 5]);
  });

  test("a new gallery starts symmetric again", async () => {
    const rig = createRig("new-gallery", 6, 1);

    rig.prefetcher.warm(rig.pages.page(2));
    rig.prefetcher.warm(rig.pages.page(3));
    const other = {
      ...rig.pages.page(3),
      galleryHref: "https://e.test/g/9999/zzz/",
      viewerUrl: "https://e.test/other/s/hash/9999-3",
    };
    rig.prefetcher.warm(other);
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages).sort()).toEqual([2, 4]);
  });

  test("a purged warm ends the walk silently, like a cancellation", async () => {
    const rig = createRig("purged", 6, 1);
    rig.pages.fail(4, new RequestPurgedError());
    clearEventLog();

    rig.prefetcher.warm(rig.pages.page(3));
    rig.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(startedIndices(rig.pages).sort()).toEqual([2, 4]);
    expect(
      recentEvents().filter(
        (event) => event.level === "warn" && event.message.includes("prefetch page failed"),
      ),
    ).toEqual([]);
  });

  test("two prefetchers keep independent generations and timers", async () => {
    const first = createRig("independent-a", 5, 1);
    const second = createRig("independent-b", 5, 1);

    first.prefetcher.warm(first.pages.page(3));
    second.prefetcher.warm(second.pages.page(3));
    first.prefetcher.cancel();
    first.clock.advance(PREFETCH_IDLE_MS);
    second.clock.advance(PREFETCH_IDLE_MS);
    await flushMicrotasks(500);

    expect(first.pages.calls).toEqual([]);
    expect(startedIndices(second.pages).sort()).toEqual([2, 4]);
  });
});

describe("pageImageBytes", () => {
  function bytesPage(fileInfo: string): PageData {
    const pages = new FakePages("bytes", 6);
    pages.fileInfo.set(1, fileInfo);
    return pages.page(1);
  }

  test("reads the native file size in front of the dimensions", () => {
    expect(pageImageBytes(bytesPage("1,234 KB :: 800 x 1200"))).toBe(1_234 * 1024);
    expect(pageImageBytes(bytesPage("2.5 MB :: 1280 x 1810"))).toBe(Math.round(2.5 * 1024 ** 2));
    expect(pageImageBytes(bytesPage("3 GB :: 8000 x 12000"))).toBe(3 * 1024 ** 3);
  });

  test("returns null when the info bar has no size", () => {
    expect(pageImageBytes(bytesPage(""))).toBeNull();
    expect(pageImageBytes(bytesPage("800 x 1200"))).toBeNull();
    expect(pageImageBytes(bytesPage("0 KB :: 800 x 1200"))).toBeNull();
  });
});
