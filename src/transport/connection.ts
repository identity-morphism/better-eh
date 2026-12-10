/**
 * The browser's data-saving hints.
 *
 * The Network Information API is not in the DOM lib and is absent in some engines. This module is
 * the one reader of it: every consumer starts from {@link connectionInfo} instead of re-declaring
 * the interface and re-checking the 2G spellings. The user's mode can force the gate on or off.
 */

import type { DataSaverMode } from "../settings-schema";

/** The effective-type spellings the Network Information API reports. */
export type EffectiveType = "slow-2g" | "2g" | "3g" | "4g";

/** The connection fields the app reads; absent in engines without the Network Information API. */
export interface NetworkConnectionInfo {
  readonly saveData?: boolean;
  readonly effectiveType?: EffectiveType;
  readonly downlink?: number;
}

/** The slice of `Navigator` this module reads. */
export interface NavigatorLike {
  readonly connection?: NetworkConnectionInfo;
}

/** The browser's connection snapshot, or undefined when the API is absent. */
export function connectionInfo(
  nav: NavigatorLike = globalThis.navigator as unknown as NavigatorLike,
): NetworkConnectionInfo | undefined {
  return nav.connection;
}

/** True for a 2G-class effective type. */
export function isSlowLink(connection: NetworkConnectionInfo | undefined): boolean {
  return connection?.effectiveType === "slow-2g" || connection?.effectiveType === "2g";
}

/** True when the browser or the network asks for less data. Exported for tests. */
export function browserSavesData(
  nav: NavigatorLike = globalThis.navigator as unknown as NavigatorLike,
): boolean {
  const connection = connectionInfo(nav);
  return connection?.saveData === true || isSlowLink(connection);
}

/** Apply the user's mode over the browser hint. */
export function shouldSaveData(
  mode: DataSaverMode,
  nav: NavigatorLike = globalThis.navigator as unknown as NavigatorLike,
): boolean {
  if (mode === "on") {
    return true;
  }
  if (mode === "off") {
    return false;
  }
  return browserSavesData(nav);
}

/**
 * How much speculative image data the current link can afford.
 *
 * Save-Data is the separate gate above: this factor only scales the byte budget for links that are
 * not metered but are still slow. Unknown connections get the full budget. The factor is applied
 * once, to the byte budget only; prefetch depth is the configured count.
 */

/** A multiplier in `(0, 1]` for the speculative byte budget on this link. */
function linkFactor(nav: NavigatorLike): number {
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
