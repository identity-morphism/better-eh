import { el } from "./dom";

/**
 * Copy text to the clipboard: async Clipboard API first, then the selection fallback for managers
 * and contexts without it. Resolves whether the copy landed.
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && "clipboard" in navigator) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the selection path.
    }
  }
  if (typeof document.execCommand !== "function") {
    return false;
  }
  const area = el("textarea", { class: "sr-only", readonly: "" });
  area.value = text;
  document.body.append(area);
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
