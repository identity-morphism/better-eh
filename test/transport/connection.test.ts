import { describe, expect, test } from "bun:test";

import type { NavigatorLike, NetworkConnectionInfo } from "../../src/transport/connection";
import { browserSavesData, shouldSaveData } from "../../src/transport/connection";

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
