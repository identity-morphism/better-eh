import { beforeEach, describe, expect, test } from "bun:test";

import { clearResume, getResume, RESUME_TTL_MS, saveResume } from "../../src/data/resume";
import type { GalleryData } from "../../src/types";
import { viewContext } from "./dom";
import { GALLERY_URL, mountGallery, renderGalleryAt } from "./gallery-harness";

function save(pageNum: number, now = Date.now()): void {
  saveResume(
    GALLERY_URL,
    {
      pageUrl: `https://e-hentai.org/s/hash/${pageNum}-7`,
      pageNum,
      counterText: `${pageNum} / 42`,
    },
    now,
  );
}

describe("gallery resume control", () => {
  let host: HTMLElement;
  let data: GalleryData;

  beforeEach(async () => {
    ({ host, data } = await mountGallery({
      prepare: () => {
        GM_setValue("eh:resume:v1", {});
        GM_setValue("eh:library:v1", {});
      },
    }));
  });

  test("offers the saved page with its counter as context", () => {
    save(17);
    renderGalleryAt(host, data);

    const link = host.querySelector<HTMLAnchorElement>(".gallery-resume");
    expect(link?.textContent).toContain("Resume page 17");
    expect(link?.getAttribute("href")).toBe("https://e-hentai.org/s/hash/17-7");
    expect(link?.getAttribute("title")).toContain("17 / 42");
  });

  test("omits the control when there is no live position", () => {
    save(2, Date.now() - RESUME_TTL_MS - 1);
    renderGalleryAt(host, data);
    expect(host.querySelector(".gallery-resume")).toBeNull();
  });

  test("the primary Read button becomes the resume action", () => {
    save(17);
    renderGalleryAt(host, data);

    const primary = host.querySelector<HTMLAnchorElement>(".gallery-actions .btn-primary");
    expect(primary?.classList.contains("gallery-resume")).toBe(true);
    expect(primary?.textContent).toContain("Resume page 17");
    expect(primary?.getAttribute("href")).toBe("https://e-hentai.org/s/hash/17-7");
  });

  test("without a record the primary button stays the plain Read action", () => {
    renderGalleryAt(host, data);

    const primary = host.querySelector<HTMLAnchorElement>(".gallery-actions .btn-primary");
    expect(primary?.classList.contains("gallery-resume")).toBe(false);
    expect(primary?.textContent).toContain("Read");
    expect(host.querySelector(".gallery-resume-clear")).toBeNull();
  });

  test("clearing turns the primary button back into Read in place", () => {
    save(9);
    renderGalleryAt(host, data);

    host.querySelector<HTMLButtonElement>(".gallery-resume-clear")?.click();

    const primary = host.querySelector<HTMLAnchorElement>(".gallery-actions .btn-primary");
    expect(primary?.classList.contains("gallery-resume")).toBe(false);
    expect(primary?.textContent).toContain("Read");
    expect(primary?.getAttribute("href")).toBe(data.firstPageHref);
    expect(host.querySelector(".gallery-resume-clear")).toBeNull();
  });

  test("clearing progress elsewhere reverts the primary button to Read", () => {
    save(9);
    renderGalleryAt(host, data);
    expect(
      host.querySelector(".gallery-actions .btn-primary")?.classList.contains("gallery-resume"),
    ).toBe(true);

    // The Continue popover clears through this same call while the gallery stays mounted.
    clearResume(GALLERY_URL);

    const primary = host.querySelector<HTMLAnchorElement>(".gallery-actions .btn-primary");
    expect(primary?.classList.contains("gallery-resume")).toBe(false);
    expect(primary?.textContent).toContain("Read");
    expect(primary?.getAttribute("href")).toBe(data.firstPageHref);
    expect(host.querySelector(".gallery-resume-clear")).toBeNull();
  });

  test("clears the record without opening the page", () => {
    save(9);
    const navigations: string[] = [];
    renderGalleryAt(host, data, viewContext({ navigate: (url) => navigations.push(url) }));

    host.querySelector<HTMLButtonElement>(".gallery-resume-clear")?.click();

    expect(host.querySelector(".gallery-resume")).toBeNull();
    expect(getResume(GALLERY_URL)).toBeNull();
    expect(navigations).toEqual([]);
  });
});
