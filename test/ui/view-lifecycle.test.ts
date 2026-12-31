import { beforeEach, describe, expect, test } from "bun:test";

import type { Route } from "../../src/routes/types";
import type { ViewLifecycle, ViewLifecycleDeps } from "../../src/view-lifecycle";
import { createViewLifecycle } from "../../src/view-lifecycle";
import { installDom } from "./dom";

const ROUTE: Route = { kind: "settings", url: "https://e-hentai.org/settings" };

interface Harness {
  lifecycle: ViewLifecycle;
  calls: string[];
  scrolls: number[];
  scheduled: Array<() => void>;
  tracked: HTMLElement[];
}

function harness(
  host: () => HTMLElement | null,
  overrides: Partial<ViewLifecycleDeps> = {},
): Harness {
  const calls: string[] = [];
  const scrolls: number[] = [];
  const scheduled: Array<() => void> = [];
  const tracked: HTMLElement[] = [];
  const lifecycle = createViewLifecycle({
    host,
    closePanels: () => {
      calls.push("close");
    },
    resetViewMode: () => {
      calls.push("reset");
    },
    trackSticky: (root) => {
      tracked.push(root);
      return () => {
        calls.push("dispose");
      };
    },
    scrollTo: (y) => {
      scrolls.push(y);
    },
    scheduleScroll: (fn) => {
      scheduled.push(fn);
    },
    setTitle: (title) => {
      doc.title = title;
    },
    ...overrides,
  });
  return { lifecycle, calls, scrolls, scheduled, tracked };
}

let doc: Document;
let host: HTMLElement;

beforeEach(() => {
  doc = installDom();
  host = doc.createElement("main");
  host.append(doc.createElement("p"));
});

describe("view lifecycle", () => {
  test("clears the host, renders the view, titles the document and records the route", () => {
    const h = harness(() => host);
    const rendered: Array<{ host: HTMLElement; signal: AbortSignal }> = [];

    const signal = h.lifecycle.mount({
      route: ROUTE,
      title: "Settings · e-hentai",
      render: (root, mountSignal) => {
        rendered.push({ host: root, signal: mountSignal });
        root.append(doc.createElement("section"));
      },
    });

    expect(signal).not.toBeNull();
    expect(host.querySelector("p")).toBeNull();
    expect(host.querySelector("section")).not.toBeNull();
    expect(rendered).toHaveLength(1);
    expect(rendered[0]?.host).toBe(host);
    expect(rendered[0]?.signal === signal).toBe(true);
    expect(doc.title).toBe("Settings · e-hentai");
    expect(h.tracked).toEqual([host]);
    expect(h.lifecycle.currentRoute()).toBe(ROUTE);
    expect(h.calls).toEqual(["close", "reset"]);
  });

  test("aborts the previous mount and disposes its sticky tracker", () => {
    const h = harness(() => host);

    const first = h.lifecycle.mount({ route: ROUTE, title: "First", render: () => undefined });
    expect(first?.aborted).toBe(false);

    h.lifecycle.mount({ route: ROUTE, title: "Second", render: () => undefined });

    expect(first?.aborted).toBe(true);
    expect(h.tracked).toHaveLength(2);
    expect(h.calls).toContain("dispose");
    expect(doc.title).toBe("Second");
  });

  test("uses the retrying restore for a saved position and stops it on the next mount", () => {
    const restored: number[] = [];
    const stopped: number[] = [];
    const h = harness(() => host, {
      restoreScroll: (y) => {
        restored.push(y);
        return () => {
          stopped.push(y);
        };
      },
    });

    h.lifecycle.mount({ route: ROUTE, title: "Restored", scrollY: 4000, render: () => undefined });

    expect(restored).toEqual([4000]);
    expect(h.scheduled).toHaveLength(0);

    h.lifecycle.mount({ route: ROUTE, title: "Next", render: () => undefined });
    expect(stopped).toEqual([4000]);
  });

  test("leaves the previous mount untouched when the host is gone", () => {
    const stopped: number[] = [];
    let currentHost: HTMLElement | null = host;
    const h = harness(() => currentHost, {
      restoreScroll: (y) => {
        return () => {
          stopped.push(y);
        };
      },
    });

    const signal = h.lifecycle.mount({
      route: ROUTE,
      title: "Restored",
      scrollY: 4000,
      render: () => undefined,
    });
    currentHost = null;

    const result = h.lifecycle.mount({ route: ROUTE, title: "Gone", render: () => undefined });

    expect(result).toBeNull();
    expect(stopped).toEqual([]);
    expect(signal?.aborted).toBe(false);
    expect(h.lifecycle.currentRoute()).toEqual(ROUTE);
  });

  test("a cancel during render suppresses this mount's restore and top scroll", () => {
    const restored: number[] = [];
    const h = harness(() => host, {
      restoreScroll: (y) => {
        restored.push(y);
        return () => undefined;
      },
    });

    h.lifecycle.mount({
      route: ROUTE,
      title: "Anchored",
      scrollY: 4000,
      render: () => {
        h.lifecycle.cancelScrollRestore();
      },
    });
    expect(restored).toEqual([]);

    h.lifecycle.mount({
      route: ROUTE,
      title: "Anchored top",
      scrollY: 0,
      render: () => {
        h.lifecycle.cancelScrollRestore();
      },
    });
    expect(h.scheduled).toHaveLength(0);

    // The cancel was scoped to those mounts: the next one restores again.
    h.lifecycle.mount({ route: ROUTE, title: "Next", scrollY: 4000, render: () => undefined });
    expect(restored).toEqual([4000]);
  });

  test("a cancel after mount stops the active restore", () => {
    const stopped: number[] = [];
    const h = harness(() => host, {
      restoreScroll: (y) => {
        return () => {
          stopped.push(y);
        };
      },
    });

    h.lifecycle.mount({ route: ROUTE, title: "Restored", scrollY: 4000, render: () => undefined });
    h.lifecycle.cancelScrollRestore();

    expect(stopped).toEqual([4000]);
    // A second cancel has no active restore to stop.
    h.lifecycle.cancelScrollRestore();
    expect(stopped).toEqual([4000]);
  });

  test("a cancel before any mount does not suppress the first restore", () => {
    const restored: number[] = [];
    const h = harness(() => host, {
      restoreScroll: (y) => {
        restored.push(y);
        return () => undefined;
      },
    });

    h.lifecycle.cancelScrollRestore();
    h.lifecycle.mount({ route: ROUTE, title: "First", scrollY: 4000, render: () => undefined });

    expect(restored).toEqual([4000]);
  });

  test("schedules the top, scrolls immediately for null and leaves the position alone when omitted", () => {
    const restored: number[] = [];
    const h = harness(() => host, {
      restoreScroll: (y) => {
        restored.push(y);
        return () => undefined;
      },
    });

    h.lifecycle.mount({ route: ROUTE, title: "Top", scrollY: 0, render: () => undefined });
    expect(restored).toEqual([]);
    expect(h.scheduled).toHaveLength(1);

    h.scheduled[0]?.();
    expect(h.scrolls).toEqual([0]);

    h.lifecycle.mount({ route: ROUTE, title: "Null", scrollY: null, render: () => undefined });
    expect(h.scrolls).toEqual([0, 0]);

    h.lifecycle.mount({ route: ROUTE, title: "Omitted", render: () => undefined });
    expect(h.scrolls).toEqual([0, 0]);
    expect(h.scheduled).toHaveLength(1);
  });

  test("moves focus to the host only on a user navigation", () => {
    const h = harness(() => host);
    let focused = 0;
    host.focus = () => {
      focused += 1;
    };

    h.lifecycle.mount({ route: ROUTE, title: "Cold", render: () => undefined });
    expect(focused).toBe(0);

    h.lifecycle.mount({ route: ROUTE, title: "Focused", focus: true, render: () => undefined });
    expect(focused).toBe(1);
  });

  test("runs the registered leave guard and clears it on the next mount", () => {
    const h = harness(() => host);
    expect(h.lifecycle.guard()).toBe(true);

    let runs = 0;
    h.lifecycle.setLeaveGuard(() => {
      runs += 1;
      return false;
    });
    expect(h.lifecycle.guard()).toBe(false);
    expect(runs).toBe(1);

    h.lifecycle.setLeaveGuard(() => true);
    expect(h.lifecycle.guard()).toBe(true);
    expect(runs).toBe(1);

    h.lifecycle.setLeaveGuard(() => false);
    h.lifecycle.setLeaveGuard(null);
    expect(h.lifecycle.guard()).toBe(true);

    h.lifecycle.setLeaveGuard(() => false);
    h.lifecycle.mount({ route: ROUTE, title: "Next", render: () => undefined });

    expect(h.lifecycle.guard()).toBe(true);
    expect(runs).toBe(1);
  });

  test("defaults every step to the globals when only the host is supplied", () => {
    // Sticky tracking observes resizes and coalesces on animation frames; stub both timers.
    const globals = globalThis as unknown as Record<string, unknown>;
    globals.ResizeObserver = class {
      observe(): void {}
      disconnect(): void {}
    };
    const view = (globalThis as { window: Window }).window as unknown as Record<string, unknown>;
    view.requestAnimationFrame = (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    };
    view.cancelAnimationFrame = () => undefined;

    const lifecycle = createViewLifecycle({ host: () => host });
    const signal = lifecycle.mount({
      route: ROUTE,
      title: "Defaults",
      render: (root) => {
        root.append(doc.createElement("section"));
      },
    });

    expect(signal).not.toBeNull();
    expect(doc.title).toBe("Defaults");
    expect(host.querySelector("section")).not.toBeNull();
    // The default sticky tracker ran against the mounted host.
    expect(doc.documentElement.style.getPropertyValue("--topbar-h")).toBe("0px");
  });

  test("renders nothing and returns null when the host is gone", () => {
    const h = harness(() => null);
    const initialTitle = doc.title;
    let rendered = false;

    const signal = h.lifecycle.mount({
      route: ROUTE,
      title: "Nowhere",
      scrollY: 12,
      render: () => {
        rendered = true;
      },
    });

    expect(signal).toBeNull();
    expect(rendered).toBe(false);
    expect(h.calls).toEqual([]);
    expect(h.scrolls).toEqual([]);
    expect(h.scheduled).toEqual([]);
    expect(doc.title).toBe(initialTitle);
  });

  test("cross-fades fresh navigations through a view transition, but never a restore", () => {
    let transitions = 0;
    Object.assign(doc, {
      startViewTransition: (callback: () => void) => {
        transitions += 1;
        callback();
        return { finished: Promise.resolve(undefined) };
      },
    });
    const h = harness(() => host);

    const fresh = h.lifecycle.mount({
      route: ROUTE,
      title: "Fresh",
      scrollY: null,
      render: () => undefined,
    });
    expect(transitions).toBe(1);
    expect(fresh?.aborted).toBe(false);

    h.lifecycle.mount({
      route: ROUTE,
      title: "Restored",
      scrollY: 400,
      render: () => undefined,
    });
    expect(transitions).toBe(1);
  });

  test("the signal is this mount's before a deferred transition renders", () => {
    // Browsers run the update callback in a later task, after capturing the old view.
    const pending: Array<() => void> = [];
    Object.assign(doc, {
      startViewTransition: (callback: () => void) => {
        pending.push(callback);
        return { finished: Promise.resolve(undefined) };
      },
    });
    const h = harness(() => host);
    let rendered = false;

    const signal = h.lifecycle.mount({
      route: ROUTE,
      title: "Deferred",
      scrollY: null,
      render: () => {
        rendered = true;
      },
    });

    expect(pending.length).toBe(1);
    expect(rendered).toBe(false);
    expect(signal).not.toBeNull();
    expect(signal?.aborted).toBe(false);

    for (const update of pending) {
      update();
    }
    expect(rendered).toBe(true);
    expect(signal?.aborted).toBe(false);
  });

  test("a supplied transition owns the deferral instead of the platform", () => {
    let platformStarts = 0;
    Object.assign(doc, {
      startViewTransition: (callback: () => void) => {
        platformStarts += 1;
        callback();
        return { finished: Promise.resolve(undefined) };
      },
    });
    const pending: Array<() => void> = [];
    const h = harness(() => host, {
      startTransition: (run) => {
        pending.push(run);
      },
    });
    let rendered = false;

    const signal = h.lifecycle.mount({
      route: ROUTE,
      title: "Seamed",
      scrollY: null,
      render: () => {
        rendered = true;
      },
    });

    // The dependency is the only thing the mount consults, so the platform is never asked.
    expect(platformStarts).toBe(0);
    expect(pending.length).toBe(1);
    expect(rendered).toBe(false);
    expect(signal?.aborted).toBe(false);

    for (const update of pending) {
      update();
    }
    expect(rendered).toBe(true);
    expect(doc.title).toBe("Seamed");
    expect(signal?.aborted).toBe(false);
  });

  test("a refused view transition still mounts the view", () => {
    Object.assign(doc, {
      startViewTransition: () => {
        throw new Error("refused");
      },
    });
    const h = harness(() => host);
    let rendered = false;

    const signal = h.lifecycle.mount({
      route: ROUTE,
      title: "Refused",
      scrollY: null,
      render: () => {
        rendered = true;
      },
    });

    expect(rendered).toBe(true);
    expect(signal?.aborted).toBe(false);
    expect(doc.title).toBe("Refused");
  });

  test("reduced motion skips the view transition", () => {
    let transitions = 0;
    Object.assign(doc, {
      startViewTransition: (callback: () => void) => {
        transitions += 1;
        callback();
        return { finished: Promise.resolve(undefined) };
      },
    });
    Object.assign(globalThis.window, {
      matchMedia: () => ({ matches: true }),
    });
    const h = harness(() => host);

    h.lifecycle.mount({
      route: ROUTE,
      title: "Quiet",
      scrollY: null,
      render: () => undefined,
    });

    expect(transitions).toBe(0);
  });
});
