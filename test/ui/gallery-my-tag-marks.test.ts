import { beforeEach, describe, expect, test } from "bun:test";

import { resetUserTagCache } from "../../src/data/my-tags";
import type { DocumentOptions, HtmlResponse } from "../../src/fetch/loader";
import { priorityOf } from "../../src/net/priority";
import { DEFAULT_SETTINGS, updateSettings } from "../../src/settings";
import { parseDocument } from "../dom";
import { flushMicrotasks } from "./async";
import { viewContext } from "./dom";
import { mountGallery, renderGalleryAt } from "./gallery-harness";

const MYTAGS_URL = "https://e-hentai.org/mytags";

/** A `/mytags` page with one watched, coloured tag and one hidden tag that the gallery shows. */
function marksDocument(): Document {
  return parseDocument(`
    <div id="usertags_outer">
      <div id="usertag_1">
        <div id="tagpreview_1" title="artist:alice"></div>
        <input id="tagwatch_1" type="checkbox" checked>
        <input id="taghide_1" type="checkbox">
        <input id="tagcolor_1" value="#ff8800">
        <input id="tagweight_1" value="10">
      </div>
      <div id="usertag_2">
        <div id="tagpreview_2" title="artist:bob smith"></div>
        <input id="tagwatch_2" type="checkbox">
        <input id="taghide_2" type="checkbox" checked>
        <input id="tagcolor_2" value="">
        <input id="tagweight_2" value="10">
      </div>
    </div>
  `);
}

function chipByText(host: HTMLElement, text: string): HTMLElement {
  const chip = [...host.querySelectorAll<HTMLElement>(".tag-chip")].find(
    (node) => node.textContent === text,
  );
  if (!chip) {
    throw new Error(`missing tag chip ${text}`);
  }
  return chip;
}

describe("gallery My Tags marks", () => {
  beforeEach(() => {
    resetUserTagCache();
    updateSettings(DEFAULT_SETTINGS);
  });

  test("outlines and annotates chips from one background My Tags read", async () => {
    const mounted = await mountGallery({ fixture: "gallery-comments.html" });
    const calls: Array<{ url: string; options: DocumentOptions }> = [];
    renderGalleryAt(mounted.host, mounted.data, viewContext(), {
      loadDocument: (url: string, options: DocumentOptions): Promise<HtmlResponse> => {
        calls.push({ url, options });
        return Promise.resolve({ doc: marksDocument(), url: MYTAGS_URL });
      },
    });
    await flushMicrotasks(4);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(MYTAGS_URL);
    expect(calls[0]?.options.priority).toBe(priorityOf("background"));

    const alice = chipByText(mounted.host, "alice");
    expect(alice.classList.contains("is-my-marked")).toBe(true);
    expect(alice.classList.contains("is-my-watched")).toBe(true);
    expect(alice.classList.contains("is-my-hidden")).toBe(false);
    expect(alice.style.getPropertyValue("--tag-mark")).toBe("#ff8800");
    expect(alice.getAttribute("aria-label")).toContain("My Tags: watched");

    const bob = chipByText(mounted.host, "bob smith");
    expect(bob.classList.contains("is-my-marked")).toBe(false);
    expect(bob.classList.contains("is-my-hidden")).toBe(true);
    expect(bob.getAttribute("aria-label")).toContain("My Tags: hidden");
  });

  test("makes no request when the setting is off", async () => {
    updateSettings({ myTagMarks: false });
    const mounted = await mountGallery({ fixture: "gallery-comments.html" });
    let calls = 0;
    renderGalleryAt(mounted.host, mounted.data, viewContext(), {
      loadDocument: () => {
        calls += 1;
        return Promise.resolve({ doc: marksDocument(), url: MYTAGS_URL });
      },
    });
    await flushMicrotasks(4);

    expect(calls).toBe(0);
    expect(chipByText(mounted.host, "alice").classList.contains("is-my-marked")).toBe(false);
  });

  test("makes no request on an anonymous page", async () => {
    const mounted = await mountGallery({ fixture: "gallery.html" });
    let calls = 0;
    renderGalleryAt(mounted.host, mounted.data, viewContext(), {
      loadDocument: () => {
        calls += 1;
        return Promise.resolve({ doc: marksDocument(), url: MYTAGS_URL });
      },
    });
    await flushMicrotasks(4);

    expect(calls).toBe(0);
  });

  test("keeps the chips when the My Tags read fails", async () => {
    const mounted = await mountGallery({ fixture: "gallery-comments.html" });
    renderGalleryAt(mounted.host, mounted.data, viewContext(), {
      loadDocument: () => Promise.reject(new Error("offline")),
    });
    await flushMicrotasks(4);

    const alice = chipByText(mounted.host, "alice");
    expect(alice.classList.contains("is-my-marked")).toBe(false);
  });

  test("reuses the session cache on a later gallery", async () => {
    const first = await mountGallery({ fixture: "gallery-comments.html" });
    let calls = 0;
    const deps = {
      loadDocument: () => {
        calls += 1;
        return Promise.resolve({ doc: marksDocument(), url: MYTAGS_URL });
      },
    };
    renderGalleryAt(first.host, first.data, viewContext(), deps);
    await flushMicrotasks(4);

    const second = await mountGallery({ fixture: "gallery-comments.html" });
    renderGalleryAt(second.host, second.data, viewContext(), deps);
    await flushMicrotasks(4);

    expect(calls).toBe(1);
    expect(chipByText(second.host, "alice").classList.contains("is-my-watched")).toBe(true);
  });
});
