import { beforeEach, describe, expect, test } from "bun:test";

import { HTMLElement as LinkedomElement } from "linkedom";

import { recordProgress, snapshot } from "../../src/data/library";
import { renderTopbar } from "../../src/ui/topbar";
import { installDom, mountHost } from "./dom";

let host: HTMLElement;

function render(): void {
  host.append(
    renderTopbar({
      onSearch: () => undefined,
      signal: new AbortController().signal,
    }),
  );
}

function continuePanel(): HTMLElement {
  const panel = document.querySelector<HTMLElement>(".continue-panel");
  if (!panel) {
    throw new Error("missing continue panel");
  }
  return panel;
}

function openContinue(): HTMLElement {
  host.querySelector<HTMLButtonElement>('[aria-label="Continue reading"]')?.click();
  return continuePanel();
}

/** Seed the two sample galleries the focus tests rebuild around. */
function seedTwo(): void {
  const now = Date.now();
  recordProgress(
    "https://e-hentai.org/g/111/aaaa/",
    {
      pageUrl: "https://e-hentai.org/s/hash/4-111",
      pageNum: 4,
      counterText: "4 / 10",
      title: "Older",
    },
    now,
  );
  recordProgress(
    "https://e-hentai.org/g/222/bbbb/",
    {
      pageUrl: "https://e-hentai.org/s/hash/9-222",
      pageNum: 9,
      counterText: "9 / 20",
      title: "Newer",
    },
    now + 1000,
  );
}

/** Record focus calls instead: linkedom has no document.activeElement to read back. */
function recordFocus(): { focused: Element[]; restore: () => void } {
  const focused: Element[] = [];
  const proto = LinkedomElement.prototype as unknown as { focus: () => void };
  const originalFocus = proto.focus;
  proto.focus = function focus(this: HTMLElement): void {
    focused.push(this);
  };
  return {
    focused,
    restore: () => {
      proto.focus = originalFocus;
    },
  };
}

beforeEach(() => {
  installDom();
  GM_setValue("eh:library:v1", {});
  GM_setValue("eh:resume:v1", {});
  host = mountHost();
  render();
});

describe("continue reading popover", () => {
  test("is reachable signed out and says so when nothing is saved", () => {
    const panel = openContinue();
    expect(panel.querySelector(".continue-title")?.textContent).toBe("Continue reading");
    expect(panel.querySelector(".continue-empty")?.textContent).toContain(
      "No saved reading positions yet",
    );
    expect(panel.querySelector(".continue-item")).toBeNull();
  });

  test("lists live resumes newest first with title, counter and cover", () => {
    const now = Date.now();
    recordProgress(
      "https://e-hentai.org/g/111/aaaa/",
      {
        pageUrl: "https://e-hentai.org/s/hash/4-111",
        pageNum: 4,
        counterText: "4 / 10",
        title: "Older",
      },
      now,
    );
    recordProgress(
      "https://e-hentai.org/g/222/bbbb/",
      {
        pageUrl: "https://e-hentai.org/s/hash/9-222",
        pageNum: 9,
        counterText: "9 / 20",
        title: "Newer",
        cover: "https://img.example/222.jpg",
      },
      now + 1000,
    );

    const panel = openContinue();
    const links = [...panel.querySelectorAll<HTMLAnchorElement>(".continue-link")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://e-hentai.org/s/hash/9-222",
      "https://e-hentai.org/s/hash/4-111",
    ]);
    expect(links[0]?.textContent).toContain("Newer");
    expect(links[0]?.textContent).toContain("Resume p. 9");
    expect(links[0]?.textContent).toContain("9 / 20");
    expect(links[1]?.textContent).toContain("Older");
    expect(panel.querySelector(".continue-cover")?.getAttribute("src")).toBe(
      "https://img.example/222.jpg",
    );
  });

  test("removing a row forgets only that gallery, and clear-all forgets the rest", () => {
    const now = Date.now();
    recordProgress(
      "https://e-hentai.org/g/111/aaaa/",
      {
        pageUrl: "https://e-hentai.org/s/hash/4-111",
        pageNum: 4,
        counterText: "4 / 10",
        title: "Older",
      },
      now,
    );
    recordProgress(
      "https://e-hentai.org/g/222/bbbb/",
      {
        pageUrl: "https://e-hentai.org/s/hash/9-222",
        pageNum: 9,
        counterText: "9 / 20",
        title: "Newer",
      },
      now + 1000,
    );

    let panel = openContinue();
    panel.querySelector<HTMLButtonElement>(".continue-remove")?.click();
    panel = continuePanel();
    expect(panel.querySelectorAll(".continue-item")).toHaveLength(1);
    expect(panel.textContent).toContain("Older");
    expect(snapshot().has("222/bbbb")).toBe(false);

    panel.querySelector<HTMLButtonElement>(".continue-clear")?.click();
    panel = continuePanel();
    expect(panel.querySelector(".continue-item")).toBeNull();
    expect(panel.textContent).toContain("No saved reading positions yet");
    expect(snapshot().size).toBe(0);
  });

  test("removing a row lands focus on the first remaining row control", () => {
    seedTwo();
    const panel = openContinue();
    const recorded = recordFocus();
    try {
      panel.querySelector<HTMLButtonElement>(".continue-remove")?.click();
    } finally {
      recorded.restore();
    }

    const remaining = continuePanel().querySelector(".continue-link");
    expect(remaining).not.toBeNull();
    expect(recorded.focused.at(-1)).toBe(remaining ?? undefined);
  });

  test("clear-all lands focus on the panel title instead of dropping to the page", () => {
    seedTwo();
    const panel = openContinue();
    const recorded = recordFocus();
    try {
      panel.querySelector<HTMLButtonElement>(".continue-clear")?.click();
    } finally {
      recorded.restore();
    }

    const title = continuePanel().querySelector(".continue-title");
    expect(recorded.focused.at(-1)).toBe(title ?? undefined);
  });
});
