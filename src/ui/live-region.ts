/** Live-region helpers shared by the toast, banner and favorite-status surfaces. */

import { el } from "./dom";

/**
 * The one singleton live host with `id`, created under `#eh-root` (or the body) when missing.
 *
 * Toast and banner each built this lookup by hand; both now share it. `prepend` puts the host first
 * in its root (banners stack above app chrome); the default appends.
 */
export function ensureLiveHost(
  id: string,
  className: string,
  options: { prepend?: boolean; atomic?: string } = {},
): HTMLElement {
  const existing = document.getElementById(id);
  if (existing) {
    return existing;
  }
  const host = el("div", {
    id,
    class: className,
    role: "status",
    "aria-live": "polite",
    "aria-atomic": options.atomic ?? "true",
  });
  const root = document.getElementById("eh-root") ?? document.body;
  if (options.prepend === true) {
    root.prepend(host);
  } else {
    root.append(host);
  }
  return host;
}

/**
 * Write `text` into a live region through `write`.
 *
 * Assistive tech ignores an update that leaves a region's text identical, so a repeated message is
 * blanked for one frame first; it also ignores a node inserted already carrying its text, which is
 * why the write callback never runs before the node is in the document.
 */
export function announceInto(
  node: HTMLElement,
  text: string,
  write: (value: string) => void,
): void {
  if (text !== "" && node.textContent === text) {
    write("");
    window.setTimeout(() => write(text), 16);
    return;
  }
  write(text);
}
