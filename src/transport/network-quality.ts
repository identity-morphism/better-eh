/**
 * How much speculative image data the current link can afford.
 *
 * Save-Data is a separate gate (see `connection.ts`): this factor only scales the byte budget for
 * links that are not metered but are still slow. Unknown connections get the full budget, so a
 * browser without the Network Information API behaves as before. The factor is applied once, to the
 * byte budget only; prefetch depth is the configured count.
 */

import type { NavigatorLike } from "./connection";
import { connectionInfo, isSlowLink } from "./connection";

/** A multiplier in `(0, 1]` for the speculative byte budget on this link. */
function linkFactor(nav: NavigatorLike = globalThis.navigator as unknown as NavigatorLike): number {
  const connection = connectionInfo(nav);
  if (connection === undefined) {
    return 1;
  }

  let factor = 1;
  if (isSlowLink(connection)) {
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
 * The budget scales with the link factor, so a slow link's pages cannot each be huge. It is a cap,
 * not a promise: the nearest page in each direction is always allowed so a page turn never waits on
 * the budget.
 */
export function networkByteBudget(
  nav: NavigatorLike = globalThis.navigator as unknown as NavigatorLike,
): number {
  return Math.max(MIN_BYTE_BUDGET, Math.round(FULL_BYTE_BUDGET * linkFactor(nav)));
}
