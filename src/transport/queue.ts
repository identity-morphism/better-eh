import { getSettings } from "../settings";
import type { UserSettings } from "../types";
import { RequestPurgedError } from "./errors";

/**
 * The request classes the app schedules with, from most to least urgent.
 *
 * The order is the policy: a route's own document outranks the viewer page the reader is waiting
 * for, which outranks appended pages and background account loads. Warming is always last, so
 * speculative traffic can never delay a page the reader asked for.
 */
/** One named request class; pass it straight to `fetch(url, { priority })`. */
export type PriorityClass =
  "critical" | "navigation" | "facing" | "append" | "background" | "prefetch";

/** Descending urgency rank per class; higher starts first. Internal to the scheduler. */
const RANK: Record<PriorityClass, number> = {
  critical: 6,
  navigation: 5,
  facing: 4,
  append: 3,
  background: 2,
  prefetch: 1,
};

/**
 * A response whose body has already landed.
 *
 * The slot is held until the body arrives, so the timeout and the caller's signal cover the body
 * read as well as the headers: a stalled body rejects instead of leaking a slot.
 */
export interface MaterializedResponse {
  status: number;
  ok: boolean;
  /** The response's final address, after redirects. */
  url: string;
  headers: Headers;
  text: string;
}

interface Task {
  url: string;
  init: RequestInit;
  priority: PriorityClass;
  seq: number;
  controller: AbortController;
  resolve: (response: MaterializedResponse) => void;
  reject: (error: unknown) => void;
  detach: (() => void) | null;
}

interface RequestOptions {
  init?: RequestInit | undefined;
  priority?: PriorityClass | undefined;
  /** Drops a queued request at once; aborts a request already on the wire. */
  signal?: AbortSignal | undefined;
}

/**
 * Run `onAbort` when `signal` aborts (now, if it already has) and return the detach function. The
 * one abort-linking shape shared by the queue and the loader.
 */
export function attachAbort(signal: AbortSignal, onAbort: () => void): () => void {
  if (signal.aborted) {
    onAbort();
    return () => undefined;
  }
  signal.addEventListener("abort", onAbort, { once: true });
  return () => signal.removeEventListener("abort", onAbort);
}

/** The three pacing settings the scheduler reads; injected so tests need no global settings. */
export type QueueLimits = Pick<UserSettings, "netConcurrency" | "netIntervalMs" | "netTimeoutMs">;

/**
 * Throw away the wait, not the work, when the caller's signal aborts. The rejection is the signal's
 * own reason, preserved as-is so callers recognise their own cancellation. Shared by the loader's
 * joined loads and the data layer's shared reads, whose joiners must be able to abandon without
 * cancelling work another caller still waits on.
 */
export function waitFor<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the reason is the caller's own cancellation token, preserved verbatim
    const detach = attachAbort(signal, () => reject(signal.reason));
    // Subscribed even after an abort, so the shared load never rejects unobserved.
    void promise.then(
      (value) => {
        detach();
        resolve(value);
      },
      (error: Error) => {
        detach();
        reject(error);
      },
    );
  });
}

/** Priority-aware request scheduler with concurrency and interval limits, read from settings. */
export class RequestQueue {
  private readonly limits: () => QueueLimits;

  constructor(limits: () => QueueLimits = () => getSettings()) {
    this.limits = limits;
  }
  private readonly pending: Task[] = [];
  private active = 0;
  private lastStart = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;
  /** Set by a throttle notice; cleared by the next successful foreground response. */
  private prefetchPaused = false;

  private concurrencyLimit(): number {
    return Math.max(1, this.limits().netConcurrency);
  }

  /**
   * Whether speculative work may start without taking the last slot.
   *
   * Prefetch always leaves one slot free for the page the reader actually asked for, and it waits
   * entirely while the site is throttling us: after a throttle notice there is no spare slot until
   * a foreground request succeeds again, which is the evidence the throttle lifted. At the minimum
   * concurrency of one there is never a spare slot, so prefetch stays off: a started prefetch holds
   * its slot for the whole body and cannot be preempted by the navigation it would block.
   */
  hasSpareSlot(): boolean {
    return !this.prefetchPaused && this.active < this.concurrencyLimit() - 1;
  }

  /** Record a throttle notice: prefetch pauses until a foreground request succeeds. */
  noteThrottled(): void {
    this.prefetchPaused = true;
  }

  fetch(url: string, options: RequestOptions = {}): Promise<MaterializedResponse> {
    const { promise, resolve, reject } = Promise.withResolvers<MaterializedResponse>();
    const controller = new AbortController();
    const userSignal = options.signal;

    const task: Task = {
      url,
      init: options.init ?? {},
      priority: options.priority ?? "background",
      seq: this.seq++,
      controller,
      resolve,
      reject,
      detach: null,
    };

    if (userSignal) {
      if (userSignal.aborted) {
        reject(userSignal.reason);
        return promise;
      }
      const onAbort = (): void => {
        const index = this.pending.indexOf(task);
        if (index === -1) {
          // Already started (or settled): the transport sees the abort and `run` cleans up.
          controller.abort(userSignal.reason);
          return;
        }
        // Still queued: drop it here. Leaving it in the queue would burn a concurrency slot and
        // the start interval on a request nobody is waiting for, and a burst of canceled
        // prefetches would stall the pages the reader actually asked for.
        this.pending.splice(index, 1);
        this.finish(task);
        reject(userSignal.reason);
      };
      task.detach = attachAbort(userSignal, onAbort);
    }

    this.pending.push(task);
    this.pending.sort((a, b) => RANK[b.priority] - RANK[a.priority] || a.seq - b.seq);
    this.pump();
    return promise;
  }

  /**
   * Drop every queued request below `className`; a purged request rejects with
   * `RequestPurgedError`. Work at or above the class (every POST is `critical`) is spared.
   */
  purgeBelow(className: PriorityClass): void {
    const floor = RANK[className];
    for (let index = this.pending.length - 1; index >= 0; index--) {
      const task = this.pending[index];
      if (!task || RANK[task.priority] >= floor) {
        continue;
      }
      this.pending.splice(index, 1);
      this.finish(task);
      task.reject(new RequestPurgedError());
    }
  }

  private pump(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }

    const concurrency = this.concurrencyLimit();
    while (this.active < concurrency) {
      const task = this.pending.shift();
      if (!task) {
        return;
      }

      const now = Date.now();
      const wait = this.lastStart + this.limits().netIntervalMs - now;
      if (wait > 0) {
        this.pending.unshift(task);
        this.timer = setTimeout(() => {
          this.pump();
        }, wait);
        return;
      }

      this.active++;
      this.lastStart = now;
      void this.run(task);
    }
  }

  private async run(task: Task): Promise<void> {
    // An idle timer, reset by every chunk that lands: a body that stalls rejects and frees the
    // slot, while a slow transfer that keeps arriving is never cut off mid-page. The slot is
    // held until the body lands, so the timer and the caller's signal cover the whole transfer.
    const idleMs = Math.max(1000, this.limits().netTimeoutMs);
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const armIdle = (): void => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        task.controller.abort(new DOMException("Request timed out", "TimeoutError"));
      }, idleMs);
    };
    armIdle();

    try {
      const response = await fetch(task.url, {
        ...task.init,
        signal: task.controller.signal,
      });
      armIdle();
      const text = await readBodyText(response, armIdle);
      // A successful foreground response is the evidence a throttle lifted, so speculation may
      // resume from the next warm; prefetch and other queued classes never clear the pause.
      if (response.ok && RANK[task.priority] >= RANK.navigation) {
        this.prefetchPaused = false;
      }
      task.resolve({
        status: response.status,
        ok: response.ok,
        url: response.url,
        headers: response.headers,
        text,
      });
    } catch (error) {
      task.reject(error);
    } finally {
      clearTimeout(idleTimer);
      this.active--;
      this.finish(task);
      this.pump();
    }
  }

  private finish(task: Task): void {
    task.detach?.();
    task.detach = null;
  }
}

/**
 * Read a response body to text, re-arming the caller's idle timer on every chunk.
 *
 * Aborting the request signal rejects the pending read with the abort reason (the idle timer's
 * `TimeoutError`, or the caller's own), which is exactly the rejection the caller should see.
 * Bodies without a stream (empty responses, some test doubles) fall back to `text()`, still under
 * the same signal and timer.
 */
async function readBodyText(response: Response, armIdle: () => void): Promise<string> {
  const body = response.body;
  if (!body) {
    return response.text();
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      armIdle();
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  text += decoder.decode();
  return text;
}

export const net = new RequestQueue();
