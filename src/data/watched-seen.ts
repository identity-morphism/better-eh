/**
 * When the Watched listing was last shown, for its "new" markers.
 *
 * A gallery is new on Watched when the library first saw it after the previous Watched visit. The
 * stamp advances at the end of a Watched render, so later appends in the same visit still compare
 * against the previous visit, and a history return shows no markers at all.
 */

import { isFiniteNumber } from "../guards";
import { STORAGE_KEYS } from "../storage-keys";
import { createStore } from "../store";

const seenStore = createStore<number>({
  key: STORAGE_KEYS.watchedSeen,
  version: 1,
  empty: () => 0,
  decode: (raw) => (isFiniteNumber(raw) && raw > 0 ? raw : 0),
});

/** When Watched was last rendered; `0` before the first visit. */
export function watchedSeenAt(): number {
  return seenStore.read();
}

/** Advance the stamp to now; a stamp from this or a later clock never moves backwards. */
export function markWatchedSeen(now = Date.now()): void {
  if (now > seenStore.read()) {
    seenStore.write(now);
  }
}
