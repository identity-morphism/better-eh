import { beforeEach, describe, expect, test } from "bun:test";

import { pager } from "../../src/ui/pager";
import { installDom } from "./dom";

beforeEach(() => {
  installDom();
});

describe("pager", () => {
  test("renders previous and next links with the page info", () => {
    const nav = pager({ prev: "/?p=1", next: "/?p=3", info: "Page 2", label: "Pagination" });

    expect(nav.tagName).toBe("NAV");
    expect(nav.getAttribute("aria-label")).toBe("Pagination");
    expect(nav.hidden).toBe(false);

    const links = nav.querySelectorAll("a.pager-btn");
    expect(links).toHaveLength(2);
    expect(links[0]?.getAttribute("href")).toBe("/?p=1");
    expect(links[0]?.textContent).toBe("Previous");
    expect(links[1]?.getAttribute("href")).toBe("/?p=3");
    expect(links[1]?.textContent).toBe("Next");
    expect(nav.querySelector(".pager-info")?.textContent).toBe("Page 2");
  });

  test("renders first and last buttons beside previous and next", () => {
    const nav = pager({
      first: "/?p=0",
      prev: "/?p=1",
      next: "/?p=3",
      last: "/?p=9",
      info: "Page 2 of 10",
      label: "Gallery pages",
    });

    const links = [...nav.querySelectorAll<HTMLAnchorElement>("a.pager-btn")];
    expect(links.map((link) => link.textContent)).toEqual(["First", "Previous", "Next", "Last"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/?p=0",
      "/?p=1",
      "/?p=3",
      "/?p=9",
    ]);
    expect(nav.querySelector(".pager-first")?.querySelector("svg")).not.toBeNull();
    expect(nav.querySelector(".pager-last")?.querySelector("svg")).not.toBeNull();
  });

  test("shows the page jump when only an edge link remains, and keeps links beside the numbers", () => {
    // An infinite-scroll gallery on its first page has no Previous/Next to show, but Last alone
    // still paginates, so the jump field stays.
    const pages: number[] = [];
    const edgeOnly = pager({
      prev: null,
      next: null,
      last: "/?p=2",
      label: "Gallery pages",
      goToPage: { current: 1, go: (page) => pages.push(page) },
    });
    const input = edgeOnly.querySelector<HTMLInputElement>(".pager-jump-input");
    expect(input?.value).toBe("1");
    if (input) {
      input.value = "3";
    }
    edgeOnly
      .querySelector<HTMLFormElement>(".pager-jump")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(pages).toEqual([3]);

    const numbered = pager({
      first: "/?p=0",
      last: "/?p=9",
      prev: null,
      next: null,
      label: "Pagination",
      pages: { current: 2, total: 10, href: (page) => `/?p=${page - 1}` },
    });
    // The direction links stay beside the strip: the numbers jump, the arrows step.
    expect(numbered.querySelector(".pager-first")?.getAttribute("href")).toBe("/?p=0");
    expect(numbered.querySelector(".pager-last")?.getAttribute("href")).toBe("/?p=9");
    expect(
      [...numbered.querySelectorAll(".pager-nums > *")].map((node) => node.textContent),
    ).toEqual(["1", "2 (current page)", "3", "…", "10"]);
    expect(numbered.hidden).toBe(false);
  });

  test("numbers sit beside previous and next so a page can be clicked", () => {
    const nav = pager({
      first: "/?p=0",
      prev: "/?p=1",
      next: "/?p=3",
      last: "/?p=9",
      info: "Showing 21 - 40 of 193 images",
      label: "Gallery pages",
      pages: { current: 2, total: 10, href: (page) => `/?p=${page - 1}` },
    });

    expect([...nav.querySelectorAll(".pager-btn")].map((node) => node.textContent)).toEqual([
      "First",
      "Previous",
      "Next",
      "Last",
    ]);
    expect(nav.querySelector(".pager-info")?.textContent).toBe("Showing 21 - 40 of 193 images");
    expect(
      [...nav.querySelectorAll<HTMLAnchorElement>("a.pager-num")].map((link) =>
        link.getAttribute("href"),
      ),
    ).toEqual(["/?p=0", "/?p=2", "/?p=9"]);
  });

  test("keeps info without a disabled placeholder for a missing direction", () => {
    const infoOnly = pager({ prev: null, next: null, info: "1-20 of 20", label: "Gallery pages" });
    expect(infoOnly.querySelectorAll(".pager-btn")).toHaveLength(0);
    expect(infoOnly.querySelector(".pager-info")?.textContent).toBe("1-20 of 20");

    const oneWay = pager({ prev: "/?p=1", next: null, info: "Page 2", label: "Pagination" });
    expect(oneWay.querySelectorAll(".pager-btn")).toHaveLength(1);
    expect(oneWay.querySelector("a.pager-btn")?.getAttribute("href")).toBe("/?p=1");
    expect(oneWay.textContent).not.toContain("Next");
  });

  test("hides a bar with nothing to show", () => {
    const bare = pager({ prev: null, next: null, label: "Gallery pages" });
    expect(bare.hidden).toBe(true);
    expect(bare.querySelectorAll("a, .pager-info")).toHaveLength(0);

    const single = pager({
      prev: null,
      next: null,
      label: "Pagination",
      pages: { current: 1, total: 1, href: () => "/" },
    });
    expect(single.hidden).toBe(true);
    expect(single.querySelectorAll(".pager-num")).toHaveLength(0);
  });

  test("numbers the ends, the current page and its neighbours", () => {
    const middle = pager({
      prev: null,
      next: null,
      label: "Pagination",
      pages: { current: 5, total: 10, href: (page) => `/?page=${page - 1}` },
    });

    expect(middle.hidden).toBe(false);
    expect([...middle.querySelectorAll(".pager-nums > *")].map((node) => node.textContent)).toEqual(
      ["1", "…", "4", "5 (current page)", "6", "…", "10"],
    );
    expect(
      [...middle.querySelectorAll<HTMLAnchorElement>("a.pager-num")].map((link) =>
        link.getAttribute("href"),
      ),
    ).toEqual(["/?page=0", "/?page=3", "/?page=5", "/?page=9"]);
    expect(middle.querySelector(".pager-num.is-current")?.getAttribute("aria-current")).toBe(
      "page",
    );

    const first = pager({
      prev: null,
      next: null,
      label: "Pagination",
      pages: { current: 1, total: 10, href: (page) => `/?page=${page - 1}` },
    });
    expect([...first.querySelectorAll(".pager-nums > *")].map((node) => node.textContent)).toEqual([
      "1 (current page)",
      "2",
      "…",
      "10",
    ]);

    const contiguous = pager({
      prev: null,
      next: null,
      label: "Pagination",
      pages: { current: 3, total: 5, href: (page) => `/?page=${page - 1}` },
    });
    expect(contiguous.querySelectorAll(".pager-gap")).toHaveLength(0);
    expect(
      [...contiguous.querySelectorAll(".pager-nums > *")].map((node) => node.textContent),
    ).toEqual(["1", "2", "3 (current page)", "4", "5"]);

    const last = pager({
      prev: null,
      next: null,
      label: "Pagination",
      pages: { current: 10, total: 10, href: (page) => `/?page=${page - 1}` },
    });
    expect([...last.querySelectorAll(".pager-nums > *")].map((node) => node.textContent)).toEqual([
      "1",
      "…",
      "9",
      "10 (current page)",
    ]);
  });

  test("go-to-page submits a one-based page number and is omitted on a single page", () => {
    const pages: number[] = [];
    const nav = pager({
      prev: "/?p=1",
      next: "/?p=3",
      label: "Pagination",
      goToPage: { current: 2, go: (page) => pages.push(page) },
    });

    const input = nav.querySelector<HTMLInputElement>(".pager-jump-input");
    expect(input?.value).toBe("2");
    expect(input?.getAttribute("aria-label")).toBe("Jump to page");

    if (input) {
      input.value = "9";
    }
    nav
      .querySelector<HTMLFormElement>(".pager-jump")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(pages).toEqual([9]);

    if (input) {
      input.value = "0";
    }
    nav
      .querySelector<HTMLFormElement>(".pager-jump")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(pages).toEqual([9]);

    const single = pager({
      prev: null,
      next: null,
      label: "Pagination",
      goToPage: { current: 1, go: () => undefined },
    });
    expect(single.querySelector(".pager-jump")).toBeNull();
  });
});
