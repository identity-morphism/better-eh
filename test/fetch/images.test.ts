import { describe, expect, test } from "bun:test";

import {
  isImageCached,
  isImageReady,
  preloadImage,
  releaseImage,
  takeImage,
} from "../../src/fetch/images";
import { installDom } from "../ui/dom";

// `preloadImage` reads the global DOM and keeps one hidden container for the whole module.
installDom();

describe("preloadImage", () => {
  test("an errored image leaves the cache and the DOM, so the next call retries", () => {
    const src = "https://img.test/broken.jpg";
    const img = preloadImage(src);

    expect(preloadImage(src)).toBe(img);
    expect(img.parentNode).not.toBeNull();

    img.dispatchEvent(new Event("error"));

    expect(img.parentNode).toBeNull();
    expect(preloadImage(src)).not.toBe(img);
  });

  test("takeImage hands the element over so no second image decodes", () => {
    const src = "https://img.test/taken.jpg";
    const img = preloadImage(src);

    expect(takeImage(src)).toBe(img);
    expect(takeImage(src)).toBeNull();
    expect(preloadImage(src)).not.toBe(img);
  });

  test("releaseImage returns a decoded visible image to the cache", () => {
    const src = "https://img.test/released.jpg";
    const img = preloadImage(src);
    takeImage(src);
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 800 });

    expect(releaseImage(img, src)).toBe(true);
    expect(isImageReady(src)).toBe(true);
    expect(img.parentNode).not.toBeNull();
  });

  test("releaseImage keeps an in-flight image in the cache", () => {
    const src = "https://img.test/loading.jpg";
    const img = preloadImage(src);
    takeImage(src);
    Object.defineProperty(img, "complete", { value: false });
    Object.defineProperty(img, "naturalWidth", { value: 0 });

    expect(releaseImage(img, src)).toBe(true);
    expect(isImageCached(src)).toBe(true);
    expect(isImageReady(src)).toBe(false);
  });

  test("releaseImage refuses a broken image or another source", () => {
    const src = "https://img.test/broken-direct.jpg";
    const img = document.createElement("img");
    img.setAttribute("src", src);
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 0 });

    expect(releaseImage(img, src)).toBe(false);
    expect(releaseImage(img, "https://img.test/other.jpg")).toBe(false);
    expect(isImageCached(src)).toBe(false);
  });
});
