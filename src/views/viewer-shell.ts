/**
 * The reader shell elements, looked up once at mount.
 *
 * The shell HTML ships empty containers; the icons come from the shared set, not text glyphs.
 */

import { KEY_ACTIONS } from "../keymap-schema";
import type { KeyAction } from "../keymap-schema";
import { getSettings } from "../settings";
import { icon } from "../ui/dom";
import { keyLabel } from "../ui/settings-panel";
import { requireShell } from "./shell";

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
    elError: requireShell("img-error"),
    elErrorText: requireShell("img-error-text"),
    elErrorRetry: requireShell("img-error-retry"),
    elErrorNative: requireShell("img-error-native"),
    elPrefetch: requireShell("prefetch-strip"),
    elLoading: requireShell("img-loading"),
    elLoadingText: requireShell("img-loading-text"),
  };
  ui.elGallery.append(icon("back"));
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
