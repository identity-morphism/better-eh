import { afterEach, describe, expect, test } from "bun:test";

import { networkByteBudget, shouldSaveData } from "../../src/transport/connection";

interface FakeConnection {
  readonly saveData?: boolean;
  readonly effectiveType?: "slow-2g" | "2g" | "3g" | "4g";
  readonly downlink?: number;
}

const originalNavigator = globalThis.navigator;

/** Point the module's one `navigator` read at a fake connection for one assertion. */
function stubConnection(connection: FakeConnection | undefined): void {
  Object.defineProperty(globalThis, "navigator", {
    value: { connection },
    configurable: true,
  });
}

afterEach(() => {
  Object.defineProperty(globalThis, "navigator", {
    value: originalNavigator,
    configurable: true,
  });
});

describe("shouldSaveData", () => {
  test("honors Save-Data and 2G-class effective types", () => {
    stubConnection({ saveData: true });
    expect(shouldSaveData("auto")).toBe(true);
    stubConnection({ effectiveType: "slow-2g" });
    expect(shouldSaveData("auto")).toBe(true);
    stubConnection({ effectiveType: "2g" });
    expect(shouldSaveData("auto")).toBe(true);
    stubConnection({ effectiveType: "3g" });
    expect(shouldSaveData("auto")).toBe(false);
    stubConnection({});
    expect(shouldSaveData("auto")).toBe(false);
    stubConnection(undefined);
    expect(shouldSaveData("auto")).toBe(false);
  });

  test("honors the explicit modes over the browser hint", () => {
    stubConnection({ effectiveType: "4g" });
    expect(shouldSaveData("on")).toBe(true);
    stubConnection({ saveData: true });
    expect(shouldSaveData("off")).toBe(false);
    expect(shouldSaveData("auto")).toBe(true);
    stubConnection({ effectiveType: "4g" });
    expect(shouldSaveData("auto")).toBe(false);
  });
});

describe("networkByteBudget", () => {
  test("gives the full budget when the browser exposes no connection", () => {
    stubConnection(undefined);
    expect(networkByteBudget()).toBe(16 * 1024 * 1024);
    stubConnection({});
    expect(networkByteBudget()).toBe(16 * 1024 * 1024);
  });

  test("scales effective type and downlink down, taking the stricter of the two", () => {
    stubConnection({ effectiveType: "4g", downlink: 10 });
    expect(networkByteBudget()).toBe(16 * 1024 * 1024);
    stubConnection({ effectiveType: "3g" });
    expect(networkByteBudget()).toBe(Math.round(16 * 1024 * 1024 * 0.6));
    stubConnection({ effectiveType: "2g" });
    expect(networkByteBudget()).toBe(4 * 1024 * 1024);
    stubConnection({ downlink: 0.4 });
    expect(networkByteBudget()).toBe(4 * 1024 * 1024);
    stubConnection({ downlink: 0.8 });
    expect(networkByteBudget()).toBe(8 * 1024 * 1024);
    stubConnection({ downlink: 1.5 });
    expect(networkByteBudget()).toBe(12 * 1024 * 1024);
    stubConnection({ effectiveType: "3g", downlink: 0.4 });
    expect(networkByteBudget()).toBe(4 * 1024 * 1024);
    stubConnection({ downlink: 0.1 });
    expect(networkByteBudget()).toBe(4 * 1024 * 1024);
  });
});
