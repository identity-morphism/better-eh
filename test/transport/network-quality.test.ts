import { describe, expect, test } from "bun:test";

import type { NavigatorLike, NetworkConnectionInfo } from "../../src/transport/connection";
import { networkByteBudget } from "../../src/transport/network-quality";

function nav(connection?: NetworkConnectionInfo): NavigatorLike {
  return { connection };
}

describe("networkByteBudget", () => {
  test("gives the full budget when the browser exposes no connection", () => {
    expect(networkByteBudget(nav())).toBe(16 * 1024 * 1024);
    expect(networkByteBudget(undefined)).toBe(16 * 1024 * 1024);
  });

  test("scales effective type and downlink down, taking the stricter of the two", () => {
    expect(networkByteBudget(nav({ effectiveType: "4g", downlink: 10 }))).toBe(16 * 1024 * 1024);
    expect(networkByteBudget(nav({ effectiveType: "3g" }))).toBe(
      Math.round(16 * 1024 * 1024 * 0.6),
    );
    expect(networkByteBudget(nav({ effectiveType: "2g" }))).toBe(4 * 1024 * 1024);
    expect(networkByteBudget(nav({ downlink: 0.4 }))).toBe(4 * 1024 * 1024);
    expect(networkByteBudget(nav({ downlink: 0.8 }))).toBe(8 * 1024 * 1024);
    expect(networkByteBudget(nav({ downlink: 1.5 }))).toBe(12 * 1024 * 1024);
    expect(networkByteBudget(nav({ effectiveType: "3g", downlink: 0.4 }))).toBe(4 * 1024 * 1024);
    expect(networkByteBudget(nav({ downlink: 0.1 }))).toBe(4 * 1024 * 1024);
  });
});
