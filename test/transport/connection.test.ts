import { describe, expect, test } from "bun:test";

import type { NavigatorLike, NetworkConnectionInfo } from "../../src/transport/connection";
import {
  browserSavesData,
  networkByteBudget,
  shouldSaveData,
} from "../../src/transport/connection";

function navigatorWith(connection?: NetworkConnectionInfo): NavigatorLike {
  return { connection };
}

describe("browserSavesData", () => {
  test("honors Save-Data and 2G-class effective types", () => {
    expect(browserSavesData(navigatorWith({ saveData: true }))).toBe(true);
    expect(browserSavesData(navigatorWith({ effectiveType: "slow-2g" }))).toBe(true);
    expect(browserSavesData(navigatorWith({ effectiveType: "2g" }))).toBe(true);
    expect(browserSavesData(navigatorWith({ effectiveType: "3g" }))).toBe(false);
    expect(browserSavesData(navigatorWith())).toBe(false);
    expect(browserSavesData(navigatorWith(undefined))).toBe(false);
  });
});

describe("shouldSaveData", () => {
  const metered = navigatorWith({ saveData: true });
  const fast = navigatorWith({ effectiveType: "4g" });

  test("honors the explicit modes over the browser hint", () => {
    expect(shouldSaveData("on", fast)).toBe(true);
    expect(shouldSaveData("off", metered)).toBe(false);
    expect(shouldSaveData("auto", metered)).toBe(true);
    expect(shouldSaveData("auto", fast)).toBe(false);
  });
});

describe("networkByteBudget", () => {
  test("gives the full budget when the browser exposes no connection", () => {
    expect(networkByteBudget(navigatorWith())).toBe(16 * 1024 * 1024);
    expect(networkByteBudget(undefined)).toBe(16 * 1024 * 1024);
  });

  test("scales effective type and downlink down, taking the stricter of the two", () => {
    expect(networkByteBudget(navigatorWith({ effectiveType: "4g", downlink: 10 }))).toBe(
      16 * 1024 * 1024,
    );
    expect(networkByteBudget(navigatorWith({ effectiveType: "3g" }))).toBe(
      Math.round(16 * 1024 * 1024 * 0.6),
    );
    expect(networkByteBudget(navigatorWith({ effectiveType: "2g" }))).toBe(4 * 1024 * 1024);
    expect(networkByteBudget(navigatorWith({ downlink: 0.4 }))).toBe(4 * 1024 * 1024);
    expect(networkByteBudget(navigatorWith({ downlink: 0.8 }))).toBe(8 * 1024 * 1024);
    expect(networkByteBudget(navigatorWith({ downlink: 1.5 }))).toBe(12 * 1024 * 1024);
    expect(networkByteBudget(navigatorWith({ effectiveType: "3g", downlink: 0.4 }))).toBe(
      4 * 1024 * 1024,
    );
    expect(networkByteBudget(navigatorWith({ downlink: 0.1 }))).toBe(4 * 1024 * 1024);
  });
});
