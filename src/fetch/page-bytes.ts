import type { PageData } from "../types";

/** The native info bar's file size, e.g. `1,234 KB :: 800 x 1200`. */
const FILE_SIZE = /(\d[\d,.]*)\s*(B|KB|KiB|MB|MiB|GB|GiB)\b/i;

/** Used when a page's info bar does not carry a size. */
export const FALLBACK_PAGE_BYTES = 2_097_152;

/** The served image's file size in bytes, or null when the page did not expose one. */
export function pageImageBytes(page: PageData): number | null {
  const match = FILE_SIZE.exec(page.fileInfo);
  if (match === null) {
    return null;
  }
  const value = Number.parseFloat((match[1] ?? "").replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  const unit = (match[2] ?? "B").toUpperCase();
  const factor = unit.startsWith("G")
    ? 1024 ** 3
    : unit.startsWith("M")
      ? 1024 ** 2
      : unit.startsWith("K")
        ? 1024
        : 1;
  return Math.round(value * factor);
}
