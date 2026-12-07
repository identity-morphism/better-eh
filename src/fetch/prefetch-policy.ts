import { networkDepthFactor } from "../net/network-quality";
import type { PageData } from "../types";

/** Pages to warm in each direction for the page now on screen. */
export interface PrefetchPlan {
  readonly forward: number;
  readonly backward: number;
}

export interface PrefetchPolicyDeps {
  /** Millisecond clock, injectable for tests. */
  now?: () => number;
  /** Link quality multiplier in `(0, 1]`, injectable for tests. */
  networkFactor?: () => number;
}

export interface PrefetchPolicy {
  /**
   * Record this page view (once per viewer URL) and return the window to warm around it.
   *
   * `maxDepth` is the configured ceiling per direction; the returned window may be smaller or
   * asymmetric.
   */
  plan(page: PageData, maxDepth: number): PrefetchPlan;
  /** Forget the navigation history, as when the reader starts over. */
  reset(): void;
}

/** Sub-150 ms moves are programmatic; slower turns are reading pace. */
const MIN_DWELL_MS = 150;
const MAX_DWELL_MS = 120_000;
/** Pace at full depth; below this the reader is skipping pages faster than they can arrive. */
const FULL_PACE_MS = 3000;
const PACE_FLOOR = 0.5;
/** How strongly a settled direction shifts pages from the trailing side to the leading side. */
const DIRECTION_WEIGHT = 0.35;
const DWELL_WEIGHT = 0.3;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Build the reader's prefetch policy.
 *
 * The reader's next pages are known, so this is not a page predictor. It measures how the reader
 * actually moves — direction and dwell time — and scales the symmetric configured ceiling into an
 * asymmetric window: warm the direction being read, stop spending bytes behind it, and shrink the
 * whole window on slow links or while the reader is flipping pages faster than they can arrive.
 */
export function createPrefetchPolicy(deps: PrefetchPolicyDeps = {}): PrefetchPolicy {
  const now = deps.now ?? Date.now;
  const networkFactor = deps.networkFactor ?? networkDepthFactor;

  let last: { gallery: string; pageNum: number; at: number } | null = null;
  let lastUrl: string | null = null;
  let direction = 0;
  let dwell: number | null = null;

  function compute(maxDepth: number): PrefetchPlan {
    const ceiling = Number.isFinite(maxDepth) ? Math.max(0, Math.floor(maxDepth)) : 0;
    const measured = networkFactor();
    const link = Number.isFinite(measured) ? clamp(measured, 0, 1) : 1;
    if (ceiling < 1 || link <= 0) {
      return { forward: 0, backward: 0 };
    }

    const pace = dwell === null ? 1 : clamp(dwell / FULL_PACE_MS, PACE_FLOOR, 1);
    const base = Math.min(ceiling, Math.max(1, Math.round(ceiling * link * pace)));
    // One turn is not a direction yet: keep the window symmetric until the signal is settled, so
    // stepping back once does not immediately stop warming behind the reader.
    const shift = (Math.sign(direction) * Math.max(0, Math.abs(direction) - 0.25)) / 0.75;
    const forward = clamp(Math.round(base * (1 + 0.8 * shift)), 0, ceiling);
    const backward = clamp(Math.round(base * (1 - 0.8 * shift)), 0, ceiling);
    return { forward, backward };
  }

  return {
    plan(page, maxDepth) {
      if (page.viewerUrl === lastUrl) {
        // A remount for the same page must not count as another turn.
        return compute(maxDepth);
      }
      lastUrl = page.viewerUrl;

      const at = now();
      if (last !== null && last.gallery === page.galleryHref) {
        const delta = page.pageNum - last.pageNum;
        if (Number.isFinite(delta) && delta !== 0) {
          direction = clamp(
            direction * (1 - DIRECTION_WEIGHT) + Math.sign(delta) * DIRECTION_WEIGHT,
            -1,
            1,
          );
        }
        // Spread mode advances two pages per turn, so a normal turn is one or two pages. A very
        // long read is clamped rather than discarded, so an earlier fast burst cannot pin the
        // depth down once the reader has settled.
        const elapsed = Math.min(Math.max(0, at - last.at), MAX_DWELL_MS);
        if (Math.abs(delta) <= 2 && elapsed >= MIN_DWELL_MS) {
          dwell = dwell === null ? elapsed : dwell * (1 - DWELL_WEIGHT) + elapsed * DWELL_WEIGHT;
        }
      } else {
        direction = 0;
        dwell = null;
      }
      last = { gallery: page.galleryHref, pageNum: page.pageNum, at };
      return compute(maxDepth);
    },

    reset() {
      last = null;
      lastUrl = null;
      direction = 0;
      dwell = null;
    },
  };
}

/** The document-wide policy: reader mounts replace each other, but its measurements persist. */
export const prefetchPolicy = createPrefetchPolicy();
