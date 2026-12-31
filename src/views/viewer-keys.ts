/**
 * Reader keyboard control: page turns, zoom keys, help, gallery exit, and page jump.
 *
 * Holding a key may scroll or pan; it may not fire a request per repeat. Space scrolls most of a
 * screen and never turns the page.
 *
 * The handler listens in the capture phase and stops Space there, because Space is also a browser
 * key: Vivaldi's Fast Forward answers it on window bubble and leaves for the page's next link
 * whenever the document cannot scroll further, which a fit-height reader page never can.
 */

import type { ReaderDirection } from "../reader-mode";
import type { ReaderEnd } from "../reader-navigation";
import { getSettings, isKey, updateSetting } from "../settings";
import { isEditableTarget } from "../ui/dom";
import type { ZoomController } from "../zoom";
import type { ChromeGroup } from "./viewer-chrome";

/** Everything the key handler needs from the mount. */
export interface ViewerKeyDeps {
  signal: AbortSignal;
  zoom: ZoomController;
  /** Whether the vertical stack owns the layout right now. */
  continuous: () => boolean;
  /** Wake the chrome; `reach` names the only groups to show, or null for all. */
  wakeChrome: (reach: readonly ChromeGroup[] | null) => void;
  /** Close whichever panel is open, reporting whether one was. */
  dismissPanel: () => boolean;
  cycleLayout: () => void;
  helpOpen: () => boolean;
  setHelp: (open: boolean) => void;
  returnToGallery: () => void;
  togglePageJump: () => void;
  toggleThumbs: () => void;
  reloadImage: () => void;
  go: (direction: ReaderDirection) => void;
  goEnd: (end: ReaderEnd) => void;
}

/** Register the reader keydown handler; it dies with the mount signal. */
export function installViewerKeys(deps: ViewerKeyDeps): void {
  const { zoom } = deps;
  document.addEventListener(
    "keydown",
    (event) => {
      if (isEditableTarget(event.target)) {
        return;
      }

      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toUpperCase();
        if (key === "=" || key === "+") {
          event.preventDefault();
          zoom.updateZoom(0.1, getSettings().fitHeight);
          return;
        }
        if (key === "-" || key === "_") {
          event.preventDefault();
          zoom.updateZoom(-0.1, getSettings().fitHeight);
          return;
        }
        if (key === "0") {
          event.preventDefault();
          zoom.updateZoom(null, getSettings().fitHeight);
          return;
        }
      }

      // Holding a key may scroll or pan; it may not fire a request per repeat.
      const scrollKey = isKey(event, "up") || isKey(event, "down") || event.key === " ";
      if (event.repeat && !scrollKey) {
        return;
      }

      // A page turn by key only needs the counter; Tab has to reach every control.
      deps.wakeChrome(event.key === "Tab" ? null : ["bottom"]);

      if (zoom.handleKey(event, getSettings().fitHeight)) {
        return;
      }

      // Fixed keys answer before any bound action, so no binding can take their place. Native
      // Space/Shift+Space scrolls most of a screen and never turns the page; the document edge
      // clamps the rest.
      if (event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        const step = Math.round(window.innerHeight * 0.75);
        window.scrollBy(0, event.shiftKey ? -step : step);
        return;
      }

      if (isKey(event, "fit")) {
        updateSetting("fitHeight", !getSettings().fitHeight);
      } else if (isKey(event, "help")) {
        deps.setHelp(!deps.helpOpen());
      } else if (isKey(event, "gallery")) {
        // Escape dismisses an open panel first; a second press leaves the reader.
        if (deps.dismissPanel()) {
          return;
        }
        deps.returnToGallery();
      } else if (isKey(event, "first")) {
        event.preventDefault();
        deps.goEnd("first");
      } else if (isKey(event, "last")) {
        event.preventDefault();
        deps.goEnd("last");
      } else if (isKey(event, "reload")) {
        deps.reloadImage();
      } else if (isKey(event, "up")) {
        if (!getSettings().fitHeight || deps.continuous()) {
          event.preventDefault();
          window.scrollBy(0, -getSettings().scrollStep);
        }
      } else if (isKey(event, "down")) {
        if (!getSettings().fitHeight || deps.continuous()) {
          event.preventDefault();
          window.scrollBy(0, getSettings().scrollStep);
        }
      } else if (isKey(event, "jump")) {
        event.preventDefault();
        deps.togglePageJump();
      } else if (isKey(event, "thumbs")) {
        deps.toggleThumbs();
      } else if (isKey(event, "layout")) {
        deps.cycleLayout();
      } else if (isKey(event, "next")) {
        event.preventDefault();
        deps.go("next");
      } else if (isKey(event, "prev")) {
        event.preventDefault();
        deps.go("prev");
      }
    },
    { signal: deps.signal, capture: true },
  );
}
