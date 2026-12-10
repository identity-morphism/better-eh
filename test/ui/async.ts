/** A promise whose settlement the test controls. */
export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

export function deferred<T>(): Deferred<T> {
  return Promise.withResolvers<T>();
}

/** Await a call that must fail, returning its error instead of failing the test on the throw. */
export async function failure(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the call to fail");
}

/** Drain pending promise continuations without involving the clock. */
export async function flushMicrotasks(turns: number): Promise<void> {
  for (let turn = 0; turn < turns; turn++) {
    await Promise.resolve();
  }
}

/**
 * Flush promise continuations until `ready` holds, without binding the test to a clock.
 *
 * Every fiftieth turn also yields a macrotask: the request queue paces itself with timers, and a
 * purely microtask loop would starve the very timer a queued flow is waiting on.
 */
export async function until(ready: () => boolean, turns = 500): Promise<void> {
  for (let turn = 0; turn < turns; turn++) {
    if (ready()) {
      return;
    }
    await Promise.resolve();
    if (turn % 50 === 49) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  throw new Error("the asynchronous flow never reached its observable state");
}

/** Dispatch a primary-button click the way the local helpers did: a plain Event with button props. */
export function dispatchClick(
  node: EventTarget,
  init: { button?: number; altKey?: boolean; clientX?: number } = {},
): void {
  const event = new Event("click", { bubbles: true, cancelable: true });
  Object.assign(event, {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...init,
  });
  node.dispatchEvent(event);
}

/** Dispatch a keyboard event carrying `key` plus any modifier props. */
export function dispatchKey(
  node: EventTarget,
  type: string,
  key?: string,
  init: { shiftKey?: boolean; ctrlKey?: boolean } = {},
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  if (key !== undefined) {
    Object.defineProperty(event, "key", { value: key });
  }
  Object.assign(event, init);
  node.dispatchEvent(event);
}
