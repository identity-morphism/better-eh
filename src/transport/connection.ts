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
