import { describe, expect, test } from "bun:test";

import { networkByteBudget, networkDepthFactor } from "../../src/net/network-quality";

function nav(connection?: { effectiveType?: string; downlink?: number }): unknown {
  return { connection };
}

describe("networkDepthFactor", () => {
  test("uses the configured depth when the browser exposes no connection", () => {
    expect(networkDepthFactor(nav())).toBe(1);
    expect(networkDepthFactor(undefined)).toBe(1);
  });

  test("scales effective type and downlink down", () => {
    expect(networkDepthFactor(nav({ effectiveType: "4g", downlink: 10 }))).toBe(1);
    expect(networkDepthFactor(nav({ effectiveType: "3g" }))).toBe(0.6);
    expect(networkDepthFactor(nav({ effectiveType: "2g" }))).toBe(0.25);
    expect(networkDepthFactor(nav({ downlink: 0.4 }))).toBe(0.25);
    expect(networkDepthFactor(nav({ downlink: 0.8 }))).toBe(0.5);
    expect(networkDepthFactor(nav({ downlink: 1.5 }))).toBe(0.75);
  });

  test("takes the stricter of effective type and downlink", () => {
    expect(networkDepthFactor(nav({ effectiveType: "3g", downlink: 0.4 }))).toBe(0.25);
  });
});

describe("networkByteBudget", () => {
  test("scales the window budget with the link and never drops below the floor", () => {
    expect(networkByteBudget(nav({ effectiveType: "4g", downlink: 10 }))).toBe(12 * 1024 * 1024);
    expect(networkByteBudget(nav({ effectiveType: "2g" }))).toBe(3 * 1024 * 1024);
    expect(networkByteBudget(nav({ downlink: 0.1 }))).toBe(3 * 1024 * 1024);
  });
});
