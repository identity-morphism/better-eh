import { beforeEach, describe, expect, test } from "bun:test";

import { cacheUserTags, lookupUserTag, resetUserTagCache } from "../../src/data/my-tags";
import { openTagMenu, type TagMenuHandlers } from "../../src/ui/gallery-tag-menu";
import { flushMicrotasks } from "./async";
import { installDom } from "./dom";

const flush = (): Promise<void> => flushMicrotasks(12);

describe("tag menu My Tags actions", () => {
  let anchor: HTMLButtonElement;
  let signal: AbortSignal;

  beforeEach(() => {
    resetUserTagCache();
    installDom();
    anchor = document.createElement("button");
    document.body.append(anchor);
    signal = new AbortController().signal;
  });

  function handlers(calls: Array<[string, string, string]>): TagMenuHandlers {
    return {
      vote: () => Promise.resolve(),
      addTags: () => Promise.resolve(),
      add: () => undefined,
      mark: (tag: string) => lookupUserTag(tag),
      token: null,
      watchTag: (tag: string, watched: boolean) => {
        calls.push(["watch", tag, String(watched)]);
        return Promise.resolve();
      },
      hideTag: (tag: string, hidden: boolean) => {
        calls.push(["hide", tag, String(hidden)]);
        return Promise.resolve();
      },
      colorTag: (tag: string, color: string) => {
        calls.push(["color", tag, color]);
        return Promise.resolve();
      },
      removeTag: (tag: string) => {
        calls.push(["remove", tag, ""]);
        return Promise.resolve();
      },
    };
  }

  function open(acts: TagMenuHandlers): void {
    openTagMenu(
      anchor,
      { ns: "female", name: "entry" },
      "https://e-hentai.org/tag/female:entry",
      acts,
      signal,
    );
  }

  function clickLabel(label: string): void {
    [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === label)
      ?.click();
  }

  test("watch and colour controls run the handlers with the raw tag", async () => {
    const calls: Array<[string, string, string]> = [];
    open(handlers(calls));
    const labels = [...document.querySelectorAll<HTMLButtonElement>("button")].map(
      (button) => button.textContent,
    );
    expect(labels).toContain("Watch tag");
    expect(labels).toContain("Hide tag");
    expect(labels).toContain("Apply colour");
    expect(document.querySelector<HTMLInputElement>('input[type="color"]')).not.toBeNull();

    clickLabel("Watch tag");
    await flush();
    expect(calls[0]).toEqual(["watch", "female:entry", "true"]);

    // The menu closes on success; reopen it for the colour action.
    open(handlers(calls));
    clickLabel("Apply colour");
    await flush();

    expect(calls[1]?.[0]).toBe("color");
    expect(calls[1]?.[1]).toBe("female:entry");
    expect(calls[1]?.[2]).toMatch(/^#[0-9a-f]{6}$/u);
  });

  test("hide reports the toggled boolean", async () => {
    const calls: Array<[string, string, string]> = [];
    open(handlers(calls));

    clickLabel("Hide tag");
    await flush();

    expect(calls[0]).toEqual(["hide", "female:entry", "true"]);
  });

  test("a saved watched tag shows Unwatch and Remove, and reports false", async () => {
    cacheUserTags([
      { id: 7, name: "female:entry", watched: true, hidden: false, color: "", weight: 10 },
    ]);
    const calls: Array<[string, string, string]> = [];
    open(handlers(calls));
    const labels = [...document.querySelectorAll<HTMLButtonElement>("button")].map(
      (button) => button.textContent,
    );
    expect(labels).toContain("Unwatch tag");
    expect(labels).toContain("Remove from My Tags");

    clickLabel("Unwatch tag");
    await flush();
    expect(calls[0]).toEqual(["watch", "female:entry", "false"]);

    open(handlers(calls));
    clickLabel("Remove from My Tags");
    await flush();
    expect(calls[1]).toEqual(["remove", "female:entry", ""]);
  });
});
