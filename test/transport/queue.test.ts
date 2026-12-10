import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { getSettings, updateSetting } from "../../src/settings";
import { RequestQueue } from "../../src/transport/queue";
import type { Deferred } from "../ui/async";
import { deferred, failure } from "../ui/async";

const realFetch = globalThis.fetch;

/** Replace the global transport; the queue always calls it with a plain URL string. */
function stubFetch(run: (url: string, init?: RequestInit) => Promise<Response>): void {
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return run(url, init);
  }) as typeof fetch;
}

let interval: number;
let concurrency: number;

beforeEach(() => {
  interval = getSettings().netIntervalMs;
  concurrency = getSettings().netConcurrency;
  // One slot and no wait: the queue's ordering is what these tests measure, not its pacing.
  updateSetting("netIntervalMs", 0);
  updateSetting("netConcurrency", 1);
});

afterEach(() => {
  globalThis.fetch = realFetch;
  updateSetting("netIntervalMs", interval);
  updateSetting("netConcurrency", concurrency);
});

describe("RequestQueue cancellation", () => {
  test("an aborted queued request never reaches the transport", async () => {
    const calls: string[] = [];
    const responses = new Map<string, Deferred<Response>>();
    stubFetch((url) => {
      calls.push(url);
      const entry = deferred<Response>();
      responses.set(url, entry);
      return entry.promise;
    });

    const queue = new RequestQueue();
    const first = queue.fetch("https://example.test/first");
    const controller = new AbortController();
    const second = queue.fetch("https://example.test/second", { signal: controller.signal });
    controller.abort();
    const secondError = await failure(() => second);
    expect(secondError.name).toBe("AbortError");

    const third = queue.fetch("https://example.test/third");
    const firstResponse = responses.get("https://example.test/first");
    if (!firstResponse) {
      throw new Error("the first request never started");
    }
    firstResponse.resolve(new Response("ok"));
    const firstBody = await first;
    expect(firstBody.text).toBe("ok");
    expect(firstBody.status).toBe(200);
    expect(firstBody.ok).toBe(true);

    // Aborting the queued task must not spend the single slot — even for one instant — on a
    // request nobody awaits: the third request is the one that starts next.
    expect(calls).toEqual(["https://example.test/first", "https://example.test/third"]);

    const thirdResponse = responses.get("https://example.test/third");
    if (!thirdResponse) {
      throw new Error("the third request never started");
    }
    thirdResponse.resolve(new Response("ok"));
    await third;
  });

  test("an aborted running request aborts the transport signal", async () => {
    let transportSignal: AbortSignal | undefined;
    stubFetch((_url, init) => {
      const { promise, reject } = Promise.withResolvers<Response>();
      transportSignal = init?.signal ?? undefined;
      transportSignal?.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      );
      return promise;
    });

    const queue = new RequestQueue();
    const controller = new AbortController();
    const request = queue.fetch("https://example.test/slow", { signal: controller.signal });
    controller.abort();

    const error = await failure(() => request);
    expect(error.name).toBe("AbortError");
    expect(transportSignal?.aborted).toBe(true);
  });
});

describe("RequestQueue purge", () => {
  test("spares critical work and drops speculative work by priority", async () => {
    const calls: string[] = [];
    const blocking = deferred<Response>();
    stubFetch((url) => {
      calls.push(url);
      return url.endsWith("/running") ? blocking.promise : Promise.resolve(new Response("ok"));
    });

    const queue = new RequestQueue();
    void queue.fetch("https://example.test/running");
    const post = queue.fetch("https://example.test/post", {
      priority: "critical",
      init: { method: "POST" },
    });
    const warm = queue.fetch("https://example.test/warm", {
      priority: "prefetch",
    });

    queue.purgeBelow("critical");

    const purged = await failure(() => warm);
    expect(purged.name).toBe("RequestPurgedError");

    blocking.resolve(new Response("ok"));
    await post;
    expect(calls).toEqual(["https://example.test/running", "https://example.test/post"]);
  });

  test("does not disguise purged work as a caller abort", async () => {
    stubFetch(() => new Promise<Response>(() => {}));

    const queue = new RequestQueue();
    // Occupy the only slot so the speculative request is still queued when the purge runs.
    void queue.fetch("https://example.test/running");
    const queued = queue.fetch("https://example.test/queued", {
      priority: "prefetch",
    });
    queue.purgeBelow("critical");

    const error = await failure(() => queued);
    expect(error.name).toBe("RequestPurgedError");
    expect(error).not.toBeInstanceOf(DOMException);
  });
});

describe("priority policy", () => {
  test("orders the named classes, with facing starting before prefetch", async () => {
    const calls: string[] = [];
    const blocking = deferred<Response>();
    stubFetch((url) => {
      calls.push(url);
      return url.endsWith("/blocking") ? blocking.promise : Promise.resolve(new Response("ok"));
    });

    const queue = new RequestQueue();
    // The only slot is busy, so both requests wait at the same availability.
    void queue.fetch("https://example.test/blocking");
    const prefetch = queue.fetch("https://example.test/warm", {
      priority: "prefetch",
    });
    const facing = queue.fetch("https://example.test/facing", {
      priority: "facing",
    });

    blocking.resolve(new Response("ok"));
    await Promise.all([prefetch, facing]);

    expect(calls).toEqual([
      "https://example.test/blocking",
      "https://example.test/facing",
      "https://example.test/warm",
    ]);
  });
});

describe("RequestQueue body timeout", () => {
  test("a stalled body rejects on timeout and frees the only slot", async () => {
    const timeoutMs = getSettings().netTimeoutMs;
    updateSetting("netTimeoutMs", 1000);
    const calls: string[] = [];
    stubFetch((url, init) => {
      calls.push(url);
      if (!url.endsWith("/stall")) {
        return Promise.resolve(new Response("ok"));
      }
      // Headers arrive at once; the body never does, until the transport signal aborts it.
      const signal = init?.signal;
      const stalled = {
        status: 200,
        ok: true,
        url,
        headers: new Headers(),
        text: () =>
          new Promise<string>((_resolve, reject) => {
            signal?.addEventListener(
              "abort",
              () => reject(signal.reason instanceof Error ? signal.reason : new Error("Aborted")),
              { once: true },
            );
          }),
      };
      return Promise.resolve(stalled as unknown as Response);
    });

    const queue = new RequestQueue();
    try {
      const stalled = queue.fetch("https://example.test/stall");
      const next = queue.fetch("https://example.test/next");

      const error = await failure(() => stalled);
      expect(error.name).toBe("TimeoutError");

      // The slot was freed by the timeout, so the queued request runs to completion.
      const body = await next;
      expect(body.text).toBe("ok");
      expect(calls).toEqual(["https://example.test/stall", "https://example.test/next"]);
    } finally {
      updateSetting("netTimeoutMs", timeoutMs);
    }
  });

  test("a slow body that keeps arriving is not cut off by the idle timer", async () => {
    const timeoutMs = getSettings().netTimeoutMs;
    updateSetting("netTimeoutMs", 1000);
    stubFetch(() => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("a"));
          setTimeout(() => controller.enqueue(encoder.encode("b")), 700);
          setTimeout(() => {
            controller.enqueue(encoder.encode("c"));
            controller.close();
          }, 1400);
        },
      });
      return Promise.resolve(new Response(stream));
    });

    const queue = new RequestQueue();
    try {
      // 1.4s total exceeds the 1s idle window, but no stall gap does, so the body lands whole.
      const body = await queue.fetch("https://example.test/drip");
      expect(body.text).toBe("abc");
    } finally {
      updateSetting("netTimeoutMs", timeoutMs);
    }
  });
});

describe("RequestQueue throttle pause", () => {
  test("a throttle notice removes the spare slot until a foreground request succeeds", async () => {
    // The shared harness runs one slot, where no spare slot ever exists; two make room for one.
    updateSetting("netConcurrency", 2);
    stubFetch(() => Promise.resolve(new Response("ok")));

    const queue = new RequestQueue();
    expect(queue.hasSpareSlot()).toBe(true);

    queue.noteThrottled();
    expect(queue.hasSpareSlot()).toBe(false);

    // Speculative and queued-class successes are not evidence the throttle lifted.
    await queue.fetch("https://example.test/warm", { priority: "prefetch" });
    expect(queue.hasSpareSlot()).toBe(false);
    await queue.fetch("https://example.test/append", { priority: "append" });
    expect(queue.hasSpareSlot()).toBe(false);

    // A failed foreground response is not evidence either.
    stubFetch(() => Promise.resolve(new Response("nope", { status: 500 })));
    await queue.fetch("https://example.test/page", { priority: "navigation" });
    expect(queue.hasSpareSlot()).toBe(false);

    stubFetch(() => Promise.resolve(new Response("ok")));
    await queue.fetch("https://example.test/page", { priority: "navigation" });
    expect(queue.hasSpareSlot()).toBe(true);
  });
});
