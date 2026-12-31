import { afterAll, beforeEach, describe, expect, test } from "bun:test";

import {
  clearLibrary,
  getLibraryEntry,
  recordProgress,
  RESUME_TTL_MS,
  snapshot,
} from "../../src/data/library";
import { getSettings, updateSetting } from "../../src/settings";
import { resultCard } from "../../src/ui/result-card";
import { until } from "./async";
import { installDom } from "./dom";
import { stubNetwork } from "./favorites-network";
import { listItem } from "./fixtures";

const ITEM = listItem();

const realFetch = globalThis.fetch;
const interval = getSettings().netIntervalMs;

let document: Document;

/** Open the favorite menu and pick its first folder, i.e. "Read later". */
async function chooseFolder(
  anchor: HTMLButtonElement | null | undefined,
  done: () => boolean,
): Promise<void> {
  if (anchor === null || anchor === undefined) {
    throw new Error("missing favorite button");
  }
  anchor.click();
  await until(() => document.querySelector(".fav-grid .fav-item") !== null);
  const folder = document.querySelector<HTMLButtonElement>(".fav-grid .fav-item");
  if (folder === null) {
    throw new Error("the favorite folders never rendered");
  }
  folder.click();
  await until(done);
}

beforeEach(() => {
  // The queue's default spacing is the only reason these two-step flows would be slow.
  updateSetting("netIntervalMs", 0);
  document = installDom();
  stubNetwork();
  GM_setValue("eh:library:v1", {});
});

const GALLERY_URL = "https://e-hentai.org/g/111/aaaa/";

/** Record a saved page for the shared fixture card at page 4 of 10. */
function saveProgress(now = Date.now()): void {
  recordProgress(
    GALLERY_URL,
    {
      pageUrl: "https://e-hentai.org/s/hash/4-111",
      pageNum: 4,
      counterText: "4 / 10",
    },
    now,
  );
}

afterAll(() => {
  globalThis.fetch = realFetch;
  updateSetting("netIntervalMs", interval);
});

describe("resultCard", () => {
  test("lays out a normal portrait and caps an extreme tall cover", () => {
    const article = resultCard(ITEM, new AbortController().signal);
    const cover = article.querySelector(".card-cover");

    expect(article.tagName).toBe("ARTICLE");
    expect(article.className).toBe("card");
    expect(cover).not.toBeNull();
    expect(cover?.className).not.toContain("is-tall-cover");
    expect(article.querySelector(".card-cover-wrap .fav-btn")).not.toBeNull();
    expect(article.querySelector(".card-body .card-title")).not.toBeNull();
    expect(article.querySelector(".card-posted")?.textContent).toBe("2024-01-01 12:00");

    const tall = resultCard(
      { ...ITEM, coverSize: { width: 250, height: 5000 } },
      new AbortController().signal,
    );
    expect(tall.querySelector(".card-cover")?.className).toContain("is-tall-cover");

    const unknown = resultCard({ ...ITEM, coverSize: null }, new AbortController().signal);
    expect(unknown.querySelector(".card-cover")?.className).not.toContain("is-tall-cover");
  });

  test("binds the parsed title, rating, pages and torrent link", () => {
    const article = resultCard(ITEM, new AbortController().signal);
    const title = article.querySelector(".card-title");
    expect(title?.querySelector(".card-artist")?.textContent).toBe("[Circle] ");
    expect(title?.querySelector(".card-primary")?.textContent).toBe("Alpha");
    expect(title?.querySelector(".card-secondary")?.textContent).toBe("Extra");

    const stars = article.querySelector(".rating-stars");
    expect(stars?.getAttribute("aria-label")).toBe("4 out of 5 stars");
    expect(stars?.querySelectorAll(".rating-half.is-on")).toHaveLength(8);
    expect(article.querySelector(".card-meta")?.textContent).toContain("10 pages");

    const torrent = article.querySelector<HTMLAnchorElement>(".card-torrent");
    expect(torrent?.getAttribute("href")).toBe(ITEM.torrentsHref);
    expect(torrent?.hasAttribute("data-native")).toBe(false);

    const cover = article.querySelector<HTMLImageElement>(".card-cover img");
    expect(cover?.getAttribute("width")).toBe("250");
    expect(cover?.getAttribute("height")).toBe("353");
  });

  test("falls back to Untitled when the parsed primary title is empty", () => {
    const article = resultCard(
      { ...ITEM, title: { ...ITEM.title, primary: "" } },
      new AbortController().signal,
    );

    expect(article.querySelector(".card-primary")?.textContent).toBe("Untitled");
    expect(article.querySelector(".card-cover")?.getAttribute("aria-label")).toBe("Untitled");
  });

  test("clones one cached star glyph pair into every half target", () => {
    const first = resultCard(ITEM, new AbortController().signal);
    const second = resultCard(ITEM, new AbortController().signal);
    const glyphs = (card: HTMLElement): SVGSVGElement[] => [
      ...card.querySelectorAll<SVGSVGElement>(".rating-half svg"),
    ];

    const a = glyphs(first);
    const b = glyphs(second);
    expect(a).toHaveLength(20);
    expect(b).toHaveLength(20);
    // Every cell owns its nodes: the prototype is cloned, never shared or moved.
    expect(new Set([...a, ...b]).size).toBe(40);

    expect(a[0]?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(a[0]?.getAttribute("aria-hidden")).toBe("true");
    expect(a[0]?.classList.contains("rating-half-off")).toBe(true);
    expect(a[1]?.classList.contains("rating-half-on")).toBe(true);
    expect(a[1]?.querySelector("path")?.getAttribute("fill")).toBe("currentColor");
    expect(a[0]?.querySelector("path")?.getAttribute("fill")).toBe("none");
  });

  test("renders unknown favorite state as today's neutral button", () => {
    const article = resultCard({ ...ITEM, favorite: null }, new AbortController().signal);

    const button = article.querySelector<HTMLElement>(".fav-btn");
    expect(button?.getAttribute("aria-label")).toBe("Favorite, favorite folders");
    expect(button?.getAttribute("aria-expanded")).toBe("false");
    expect(button?.classList.contains("is-favorite")).toBe(false);
    expect(button?.querySelector(".fav-label")?.textContent).toBe("Favorite");
  });

  test("the favorite button repaints the posted-date mark when the folder changes", async () => {
    document.cookie = "ipb_member_id=71";
    const article = resultCard(ITEM, new AbortController().signal);
    document.body.append(article);

    const posted = article.querySelector<HTMLElement>(".card-posted");
    expect(posted?.classList.contains("is-favorite")).toBe(false);

    await chooseFolder(
      article.querySelector<HTMLButtonElement>(".fav-btn"),
      () => posted?.classList.contains("is-favorite") === true,
    );

    expect(posted?.classList.contains("is-favorite")).toBe(true);
    expect(posted?.getAttribute("title")).toBe("In favorites: Read later");
    expect(posted?.style.getPropertyValue("--fav-color")).toBe("#c8c8c8");
    expect(article.querySelector(".fav-btn .fav-label")?.textContent).toBe(
      "Favorited · Read later",
    );

    // The same repaint outlines the card and colours the star in the folder's colour, and the
    // folder name rides next to the star (`has-folder` is what unhides the label on the cover).
    expect(article.classList.contains("is-favorite")).toBe(true);
    expect(article.style.getPropertyValue("--fav-color")).toBe("#c8c8c8");
    const button = article.querySelector<HTMLElement>(".fav-btn");
    expect(button?.style.getPropertyValue("--fav-color")).toBe("#c8c8c8");
    expect(button?.classList.contains("has-folder")).toBe(true);
  });

  test("a parsed favorite outlines the card and colours the star from the start", () => {
    const article = resultCard(
      { ...ITEM, favorite: { kind: "folder", folder: "Read later", slot: 2 } },
      new AbortController().signal,
    );

    expect(article.className).toBe("card is-favorite");
    expect(article.style.getPropertyValue("--fav-color")).toBe("#ffb057");
    const button = article.querySelector<HTMLElement>(".fav-btn");
    expect(button?.classList.contains("is-favorite")).toBe(true);
    expect(button?.classList.contains("has-folder")).toBe(true);
    expect(button?.style.getPropertyValue("--fav-color")).toBe("#ffb057");
    expect(button?.querySelector(".fav-label")?.textContent).toBe("Favorited · Read later");
  });

  test("a favorite without a known folder keeps the star gold and hides the cover label", () => {
    const article = resultCard(
      { ...ITEM, favorite: { kind: "star", slot: null } },
      new AbortController().signal,
    );

    expect(article.classList.contains("is-favorite")).toBe(true);
    expect(article.style.getPropertyValue("--fav-color")).toBe("var(--color-star)");
    const button = article.querySelector<HTMLElement>(".fav-btn");
    expect(button?.style.getPropertyValue("--fav-color")).toBe("var(--color-star)");
    expect(button?.classList.contains("has-folder")).toBe(false);
  });

  test("favorite: false drops the button but keeps the cover and meta", () => {
    const article = resultCard(ITEM, new AbortController().signal, { favorite: false });

    expect(article.querySelector<HTMLButtonElement>(".fav-btn")).toBeNull();
    expect(article.querySelector(".card-cover img")).not.toBeNull();
    expect(article.querySelector(".card-meta .cat-badge")?.textContent).toBe("Doujinshi");
  });

  test("places the cover overlay and the note in their slots", () => {
    const select = document.createElement("label");
    select.className = "favorites-select";
    const article = resultCard(ITEM, new AbortController().signal, {
      favorite: false,
      className: "favorites-card",
      cover: select,
      note: "Read later",
    });

    expect(article.className).toBe("card favorites-card");
    expect(article.querySelector(".card-cover-wrap")?.lastElementChild).toBe(select);

    const body = article.querySelector(".card-body");
    const note = body?.querySelector(".favorites-note");
    expect(note?.textContent).toBe("Read later");
    expect(note?.getAttribute("title")).toBe("Read later");
    expect(body?.lastElementChild).toBe(note);
  });

  test("shows the progress bar and resume link for a saved page", () => {
    saveProgress();
    const article = resultCard(ITEM, new AbortController().signal);

    const resume = article.querySelector<HTMLAnchorElement>(".card-resume");
    expect(resume?.textContent).toBe("Resume p. 4");
    expect(resume?.getAttribute("href")).toBe("https://e-hentai.org/s/hash/4-111");
    expect(resume?.getAttribute("title")).toBe("4 / 10");
    expect(resume?.getAttribute("aria-label")).toBe("Resume page 4 of 10");

    const bar = article.querySelector(".card-progress");
    expect(bar?.getAttribute("role")).toBe("progressbar");
    expect(bar?.getAttribute("aria-valuenow")).toBe("4");
    expect(bar?.getAttribute("aria-valuemax")).toBe("10");
    expect(article.querySelector<HTMLElement>(".card-progress-fill")?.style.width).toBe("40%");
  });

  test("reads progress from the caller's snapshot, not from storage per card", () => {
    saveProgress();
    const library = snapshot();

    const fromSnapshot = resultCard(ITEM, new AbortController().signal, { library });
    expect(fromSnapshot.querySelector(".card-resume")).not.toBeNull();

    // An empty snapshot hides progress even though storage has an entry: the card trusts the
    // one read its list render already took.
    const fromEmpty = resultCard(ITEM, new AbortController().signal, {
      library: new Map(),
    });
    expect(fromEmpty.querySelector(".card-resume")).toBeNull();
  });

  test("omits progress without a live saved page, and the bar without a page total", () => {
    const unread = resultCard(ITEM, new AbortController().signal);
    expect(unread.querySelector(".card-resume")).toBeNull();

    saveProgress(Date.now() - RESUME_TTL_MS - 1);
    const expired = resultCard(ITEM, new AbortController().signal);
    expect(expired.querySelector(".card-resume")).toBeNull();

    const noTotal = resultCard({ ...ITEM, pages: null }, new AbortController().signal, {
      resume: {
        gid: "111",
        token: "aaaa",
        firstSeenAt: Date.now(),
        lastReadAt: Date.now(),
        lastPage: {
          url: "https://e-hentai.org/s/hash/4-111",
          num: 4,
          counter: "4",
          at: Date.now(),
        },
      },
    });
    expect(noTotal.querySelector(".card-resume")?.textContent).toBe("Resume p. 4");
    expect(noTotal.querySelector(".card-progress")).toBeNull();
  });

  test("clearing the library removes the resume overlay from a mounted card", () => {
    saveProgress();
    const article = resultCard(ITEM, new AbortController().signal);
    expect(article.querySelector(".card-resume")).not.toBeNull();

    clearLibrary();

    expect(article.querySelector(".card-resume")).toBeNull();
    expect(article.querySelector(".card-progress")).toBeNull();
  });

  test("marks a finished gallery instead of offering resume, and clears progress in place", () => {
    recordProgress(GALLERY_URL, {
      pageUrl: "https://e-hentai.org/s/hash/10-111",
      pageNum: 10,
      counterText: "10 / 10",
    });
    const article = resultCard(ITEM, new AbortController().signal);
    expect(article.querySelector(".card-finished")?.textContent).toBe("Finished");
    expect(article.querySelector(".card-resume")).toBeNull();

    article.querySelector<HTMLButtonElement>(".card-clear")?.click();
    expect(article.querySelector(".card-resume-wrap")).toBeNull();
    expect(getLibraryEntry(GALLERY_URL)?.lastPage).toBeUndefined();
  });

  test("the queue toggle flips aria-pressed and persists the stamp", () => {
    const article = resultCard({ ...ITEM, href: GALLERY_URL }, new AbortController().signal);
    const button = article.querySelector<HTMLButtonElement>(".card-queue");
    expect(button?.getAttribute("aria-pressed")).toBe("false");

    button?.click();
    expect(button?.getAttribute("aria-pressed")).toBe("true");
    expect(getLibraryEntry(GALLERY_URL)?.queuedAt).toBeDefined();

    button?.click();
    expect(button?.getAttribute("aria-pressed")).toBe("false");
    expect(getLibraryEntry(GALLERY_URL)?.queuedAt).toBeUndefined();
  });

  test("paints the New badge only when asked", () => {
    const fresh = resultCard(ITEM, new AbortController().signal, { isNew: true });
    expect(fresh.querySelector(".card-new")?.textContent).toBe("New");

    const plain = resultCard(ITEM, new AbortController().signal);
    expect(plain.querySelector(".card-new")).toBeNull();
  });

  test("warms the gallery after intent rests, and not on a pass-by", async () => {
    const warmed: string[] = [];
    const warm = (href: string): void => {
      warmed.push(href);
    };
    const article = resultCard(ITEM, new AbortController().signal, { warm });
    const wrap = article.querySelector(".card-cover-wrap");
    wrap?.dispatchEvent(new Event("pointerenter"));
    await Bun.sleep(180);
    expect(warmed).toEqual([ITEM.href]);

    const passing = resultCard(ITEM, new AbortController().signal, { warm });
    const passingWrap = passing.querySelector(".card-cover-wrap");
    passingWrap?.dispatchEvent(new Event("pointerenter"));
    passingWrap?.dispatchEvent(new Event("pointerleave"));
    await Bun.sleep(180);
    expect(warmed).toEqual([ITEM.href]);
  });
});
