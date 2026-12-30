import { el } from "./dom";

export interface CoverImageOptions {
  src: string;
  /** Declared size, when the site pins one, so the box keeps the image's aspect. */
  width?: number | undefined;
  height?: number | undefined;
  className?: string;
  /** Fetch at high priority (the gallery's own cover). */
  priority?: boolean;
  /** Shared-element view-transition name, matching the same gallery's cover on the other view. */
  transitionName?: string | undefined;
  /** Paint this surface's missing-cover state when the image fails to load. */
  onMissing: () => void;
}

/** A lazy cover image that reports a load failure through `onMissing`, once. */
export function coverImg(options: CoverImageOptions): HTMLImageElement {
  const image = el("img", {
    src: options.src,
    alt: "",
    class: options.className ?? null,
    loading: options.priority === true ? null : "lazy",
    decoding: "async",
    fetchpriority: options.priority === true ? "high" : null,
    width: options.width ?? null,
    height: options.height ?? null,
  });
  if (options.transitionName !== undefined) {
    image.style.setProperty("view-transition-name", options.transitionName);
  }
  image.addEventListener("error", options.onMissing, { once: true });
  return image;
}
