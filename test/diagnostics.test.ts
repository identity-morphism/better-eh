import { beforeEach, expect, test } from "bun:test";

import { diagnosticReport } from "../src/diagnostics";
import { clearEventLog, log, recentEvents, recordError, warn } from "../src/log";

beforeEach(() => {
  clearEventLog();
});

test("keeps only the newest bounded tail", () => {
  for (let index = 0; index < 133; index += 1) {
    log("line", index);
  }
  warn("still here");

  const events = recentEvents();
  expect(events).toHaveLength(128);
  expect(events[0]?.message).toBe("line 6");
  expect(events.at(-1)).toMatchObject({ level: "warn", message: "still here" });
});

test("builds a report with version, URL, scalars and recent errors", () => {
  const globals = globalThis as unknown as {
    GM_info?: { script?: { version?: string } } | undefined;
    location?: URL | undefined;
  };
  const previousInfo = globals.GM_info;
  const previousLocation = globals.location;
  globals.GM_info = { script: { version: "9.9.9" } };
  globals.location = new URL("https://e-hentai.org/g/1/abc/");

  try {
    log("opened", { route: "/g/1" });
    recordError(new Error("boom"), "test");

    const report = diagnosticReport();

    expect(report).toContain("Better EH 9.9.9");
    expect(report).toContain("URL: https://e-hentai.org/g/1/abc/");
    expect(report).toContain("Settings:");
    expect(report).toContain('"scrollStep"');
    expect(report).not.toContain('"keymap"');
    expect(report).toContain("test Error: boom");
    expect(report).toContain("opened");
  } finally {
    globals.GM_info = previousInfo;
    globals.location = previousLocation;
  }
});

test("describes circular values instead of throwing", () => {
  const circular: Record<string, unknown> = {};
  circular.self = circular;

  expect(() => log(circular)).not.toThrow();
  expect(recentEvents()[0]?.message).toBe("[object Object]");
});
