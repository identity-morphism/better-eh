import { flushMicrotasks } from "./async";

/** Minimal IntersectionObserver: tests fire intersections by hand. */
export class TestObserver {
  static instances: TestObserver[] = [];

  readonly callback: IntersectionObserverCallback;
  readonly targets = new Set<Element>();
  readonly rootMargin: string | undefined;

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback;
    this.rootMargin = options?.rootMargin;
    TestObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.targets.add(target);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }

  disconnect(): void {
    this.targets.clear();
  }

  trigger(target: Element, isIntersecting = true): void {
    this.callback(
      [{ target, isIntersecting } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

/** Install the hand-driven observer and reset the instance log between tests. */
export function installTestObservers(): void {
  TestObserver.instances = [];
  (globalThis as unknown as Record<string, unknown>).IntersectionObserver = TestObserver;
}

export function lastObserver(): TestObserver {
  const observer = TestObserver.instances.at(-1);
  if (!observer) {
    throw new Error("no observer was created");
  }
  return observer;
}

/** Minimal ResizeObserver: tests fire changes by hand. */
export class TestResizeObserver {
  static last: TestResizeObserver | null = null;

  disconnected = false;

  readonly callback: ResizeObserverCallback;

  readonly observed = new Set<Element>();

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    TestResizeObserver.last = this;
  }

  observe(node: Element): void {
    this.observed.add(node);
  }

  unobserve(node: Element): void {
    this.observed.delete(node);
  }

  disconnect(): void {
    this.disconnected = true;
    this.observed.clear();
  }

  fire(): void {
    this.callback([], this);
  }
}

/** Drain the promise chain behind a fetch without involving the clock. */
export function settle(): Promise<void> {
  return flushMicrotasks(10);
}
