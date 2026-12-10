/**
 * One animation-frame seam for the UI.
 *
 * Browsers always have `requestAnimationFrame`; the linkedom test DOM does not. Without this
 * wrapper every coalescing module carried its own `typeof` fallback, with two different "pending"
 * sentinels. `null` here always means “already ran synchronously”.
 */

/** A scheduled frame, or null when the callback ran synchronously because rAF is missing. */
export type FrameHandle = number | null;

/** Run `callback` on the next frame, or synchronously when the environment has no rAF. */
export function requestFrame(callback: () => void): FrameHandle {
  if (typeof requestAnimationFrame !== "function") {
    callback();
    return null;
  }
  return requestAnimationFrame(callback);
}

/** Cancel a handle from {@link requestFrame}; a null handle is already settled. */
export function cancelFrame(handle: FrameHandle): void {
  if (handle !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(handle);
  }
}

/** A coalesced animation-frame callback: many schedules become one run. */
export interface Coalesced {
  /** Queue one run on the next frame; a run already queued absorbs this call. */
  schedule(): void;
  /** Drop a queued run that has not fired yet. */
  cancel(): void;
}

/** Coalesce bursts of events into at most one `callback` run per frame. */
export function coalesce(callback: () => void): Coalesced {
  let handle: FrameHandle = null;
  let pending = false;
  return {
    schedule() {
      if (pending) {
        return;
      }
      pending = true;
      handle = requestFrame(() => {
        pending = false;
        handle = null;
        callback();
      });
      if (handle === null) {
        // No rAF: the callback already ran synchronously inside requestFrame.
        pending = false;
      }
    },
    cancel() {
      cancelFrame(handle);
      handle = null;
      pending = false;
    },
  };
}
