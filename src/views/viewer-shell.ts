/**
 * The reader shell contract, owned in this one module: the ids `src/shell.html` provides, the
 * element type each id resolves to, and the single mount-time lookup that fails loudly when the
 * HTML and this list drift apart. The shell HTML ships empty containers; the icons come from the
 * shared set, not text glyphs.
 */

import { KEY_ACTIONS } from "../keymap-schema";
import type { KeyAction } from "../keymap-schema";
import { getSettings } from "../settings";
import { icon } from "../ui/dom";
import { keyLabel } from "../ui/settings-panel";

/** Every id the mounted viewer shell provides, in document order. */
export const SHELL_IDS = [
  "reader",
  "img-wrap",
  "main-img",
  "spread-img",
  "continuous",
  "hud",
  "hud-gallery",
  "hud-slideshow",
  "hud-title",
  "hud-help-btn",
  "page-nav",
  "hud-first",
  "hud-prev",
  "hud-next",
  "hud-last",
  "page-info",
  "hud-counter",
  "file-info",
  "page-links",
  "hud-original",
  "hud-forum",
  "hud-search",
  "hud-help",
  "hud-toast",
  "hud-status",
  "prefetch-strip",
  "img-loading",
  "img-loading-text",
  "img-error",
  "img-error-text",
  "img-error-retry",
  "img-error-native",
] as const;

type ShellIds = (typeof SHELL_IDS)[number];

interface ShellElements {
  reader: HTMLElement;
  "img-wrap": HTMLElement;
  "main-img": HTMLImageElement;
  "spread-img": HTMLImageElement;
  continuous: HTMLElement;
  hud: HTMLElement;
  "hud-gallery": HTMLAnchorElement;
  "hud-slideshow": HTMLButtonElement;
  "hud-title": HTMLElement;
  "hud-help-btn": HTMLButtonElement;
  "page-nav": HTMLElement;
  "hud-first": HTMLButtonElement;
  "hud-prev": HTMLButtonElement;
  "hud-next": HTMLButtonElement;
  "hud-last": HTMLButtonElement;
  "page-info": HTMLElement;
  "hud-counter": HTMLElement;
  "file-info": HTMLElement;
  "page-links": HTMLElement;
  "hud-original": HTMLAnchorElement;
  "hud-forum": HTMLAnchorElement;
  "hud-search": HTMLAnchorElement;
  "hud-help": HTMLElement;
  "hud-toast": HTMLElement;
  "hud-status": HTMLElement;
  "prefetch-strip": HTMLElement;
  "img-loading": HTMLElement;
  "img-loading-text": HTMLElement;
  "img-error": HTMLElement;
  "img-error-text": HTMLElement;
  "img-error-retry": HTMLButtonElement;
  "img-error-native": HTMLAnchorElement;
}

/** Look up one shell element, failing loudly when `shell.html` and its contract drift apart. */
export function requireShell<K extends ShellIds>(id: K): ShellElements[K] {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`missing #${id} in shell.html`);
  }
  return node as ShellElements[K];
}

/** Every reader element the mount writes to, by shell id. */
export interface ViewerShell {
  elReader: HTMLElement;
  elWrap: HTMLElement;
  elImg: HTMLImageElement;
  elSpread: HTMLImageElement;
  elContinuous: HTMLElement;
  elTitle: HTMLElement;
  elCounter: HTMLElement;
  elFileInfo: HTMLElement;
  elGallery: HTMLAnchorElement;
  elSlideshow: HTMLButtonElement;
  elFirst: HTMLButtonElement;
  elPrev: HTMLButtonElement;
  elNext: HTMLButtonElement;
  elLast: HTMLButtonElement;
  elOriginal: HTMLAnchorElement;
  elForum: HTMLAnchorElement;
  elSearch: HTMLAnchorElement;
  elHelp: HTMLElement;
  elHelpButton: HTMLButtonElement;
  elStatus: HTMLElement;
  elError: HTMLElement;
  elErrorText: HTMLElement;
  elErrorRetry: HTMLButtonElement;
  elErrorNative: HTMLAnchorElement;
  elPrefetch: HTMLElement;
  elLoading: HTMLElement;
  elLoadingText: HTMLElement;
}

/** Look up the shell in the document and seed its icon buttons. */
export function lookupViewerShell(): ViewerShell {
  const ui: ViewerShell = {
    elReader: requireShell("reader"),
    elWrap: requireShell("img-wrap"),
    elImg: requireShell("main-img"),
    elSpread: requireShell("spread-img"),
    elContinuous: requireShell("continuous"),
    elTitle: requireShell("hud-title"),
    elCounter: requireShell("hud-counter"),
    elFileInfo: requireShell("file-info"),
    elGallery: requireShell("hud-gallery"),
    elSlideshow: requireShell("hud-slideshow"),
    elFirst: requireShell("hud-first"),
    elPrev: requireShell("hud-prev"),
    elNext: requireShell("hud-next"),
    elLast: requireShell("hud-last"),
    elOriginal: requireShell("hud-original"),
    elForum: requireShell("hud-forum"),
    elSearch: requireShell("hud-search"),
    elHelp: requireShell("hud-help"),
    elHelpButton: requireShell("hud-help-btn"),
    elStatus: requireShell("hud-status"),
    elError: requireShell("img-error"),
    elErrorText: requireShell("img-error-text"),
    elErrorRetry: requireShell("img-error-retry"),
    elErrorNative: requireShell("img-error-native"),
    elPrefetch: requireShell("prefetch-strip"),
    elLoading: requireShell("img-loading"),
    elLoadingText: requireShell("img-loading-text"),
  };
  ui.elGallery.append(icon("back"));
  ui.elHelpButton.append(icon("help"));
  ui.elSlideshow.append(icon("play", true));
  ui.elFirst.append(icon("first"));
  ui.elPrev.append(icon("chevronLeft"));
  ui.elNext.append(icon("chevronRight"));
  ui.elLast.append(icon("last"));

  const keymap = getSettings().keymap;
  const knownActions = new Set<string>(KEY_ACTIONS.map((field) => field.action));
  for (const group of ui.elHelp.querySelectorAll<HTMLElement>("[data-action]")) {
    const actions = (group.dataset.action ?? "").split(/\s+/).filter(Boolean);
    if (actions.length === 0 || !actions.every((action) => knownActions.has(action))) {
      continue;
    }
    const labels = actions.flatMap((action) => keymap[action as KeyAction].map(keyLabel));
    const nodes = [...group.querySelectorAll<HTMLElement>("kbd")];
    const first = nodes[0];
    if (first === undefined) {
      continue;
    }
    first.textContent = labels.length === 0 ? "—" : labels.join(" / ");
    for (const extra of nodes.slice(1)) {
      extra.remove();
    }
  }
  return ui;
}
