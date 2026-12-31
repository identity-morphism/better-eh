import { isKey } from "../settings";
import { isEditableTarget } from "./dom";

/**
 * What a page key does in a paged view. A null entry means this view cannot turn that way at this
 * moment: the first or last page, a feed with nothing after it, or a gallery in infinite mode,
 * which appends instead of navigating.
 */
export interface PageKeyActions {
  /** Advance one page: navigate in paged mode, append in infinite mode. */
  next: (() => void) | null;
  prev: (() => void) | null;
  /** Open the reader on the gallery's saved page; feeds have no gallery to read, so they pass null. */
  read: (() => void) | null;
  /** Move the selection through a feed's results; a gallery has none, so it passes null. */
  step: ((delta: 1 | -1) => void) | null;
}

/**
 * Register the page keys the gallery and the result feeds share.
 *
 * They are the reader's own bindings, so one keymap pages everywhere: `next`/`prev` turn a page,
 * and `read` opens the reader from the gallery. The handler dies with the view's signal, and typing
 * in a field is never a page turn.
 */
export function installPageKeys(signal: AbortSignal, actions: PageKeyActions): void {
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)) {
        return;
      }
      let run: (() => void) | null = null;
      if (isKey(event, "next")) {
        run = actions.next;
      } else if (isKey(event, "prev")) {
        run = actions.prev;
      } else if (isKey(event, "read")) {
        run = actions.read;
      } else if (actions.step !== null && isKey(event, "cardNext")) {
        run = actions.step.bind(null, 1);
      } else if (actions.step !== null && isKey(event, "cardPrev")) {
        run = actions.step.bind(null, -1);
      }
      if (run === null) {
        return;
      }
      event.preventDefault();
      run();
    },
    { signal },
  );
}
