/**
 * How aggressively the current link can afford speculative work.
 *
 * Save-Data is a separate gate (see `connection.ts`): this factor only scales the configured
 * prefetch depth for links that are not metered but are still slow. Unknown connections get the
 * full depth, so a browser without the Network Information API behaves as before.
 */

interface NetworkConnection {
  readonly effectiveType?: string;
  readonly downlink?: number;
}

interface NetworkNavigator {
  readonly connection?: NetworkConnection;
}

/** A multiplier in `(0, 1]` for the configured prefetch depth. */
export function networkDepthFactor(nav: unknown = globalThis.navigator): number {
  const connection = (nav as NetworkNavigator | undefined)?.connection;
  if (connection === undefined) {
    return 1;
  }

  let factor = 1;
  if (connection.effectiveType === "slow-2g" || connection.effectiveType === "2g") {
    factor = 0.25;
  } else if (connection.effectiveType === "3g") {
    factor = 0.6;
  }

  const downlink = connection.downlink;
  if (typeof downlink === "number" && Number.isFinite(downlink) && downlink > 0) {
    if (downlink < 0.5) {
      factor = Math.min(factor, 0.25);
    } else if (downlink < 1) {
      factor = Math.min(factor, 0.5);
    } else if (downlink < 2) {
      factor = Math.min(factor, 0.75);
    }
  }

  return factor;
}

/** Full-link speculative image budget for one prefetch window. */
const FULL_BYTE_BUDGET = 16 * 1024 * 1024;
/** Even a nearly dead link may warm the page the reader is about to open. */
const MIN_BYTE_BUDGET = 512 * 1024;

/**
 * Bytes a prefetch window may spend on images on this link.
 *
 * The window budget scales with the same link factor as the depth, so a slow link gets fewer pages
 * and those pages cannot each be huge. It is a cap, not a promise: the nearest page in each
 * direction is always allowed so a page turn never waits on the budget.
 */
export function networkByteBudget(nav: unknown = globalThis.navigator): number {
  return Math.max(MIN_BYTE_BUDGET, Math.round(FULL_BYTE_BUDGET * networkDepthFactor(nav)));
}
