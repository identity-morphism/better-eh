/**
 * One gallery's favorite truth.
 *
 * A result card and the gallery header each paint the same gallery, so they read and write one
 * state instead of keeping copies of the parsed mark. A completed change outlives the view that
 * made it: the route cache can still hold the pre-mutation page, so the next state for that gallery
 * starts from the change rather than from the stale parse. Unknown (signed out, or a page without
 * the mark) is distinct from known-unfavorited: the menu's wording and the remove action depend on
 * that difference.
 */

import type { FavoriteFolder } from "../data/favorites";
import { createEmitter } from "../emitter";
import type { FavoriteMark } from "../types";
import { toFavoriteSlot } from "../types";

/**
 * One gallery's favorite truth, as the states it can actually be in: unknown (signed out, or a page
 * without the mark), known-unfavorited, or favorited, carrying the mark itself so a folder name is
 * never encoded as an empty string beside a slot.
 */
export type FavoriteSnapshot =
  { favorited: null } | { favorited: false } | { favorited: true; mark: FavoriteMark };

/** A snapshot copy whose mark cannot be mutated through the shared state. */
function copySnapshot(snapshot: FavoriteSnapshot): FavoriteSnapshot {
  return snapshot.favorited === true ? { favorited: true, mark: { ...snapshot.mark } } : snapshot;
}

export interface FavoriteState {
  readonly gid: string;
  readonly token: string;
  /** The current truth; never a copy that a caller can mutate. */
  get(): FavoriteSnapshot;
  /** Record a completed change; `folder` is null when the gallery was removed. */
  set(folder: FavoriteFolder | null): void;
  /** Observe changes; returns the unsubscribe function. */
  subscribe(listener: (snapshot: FavoriteSnapshot) => void): () => void;
}

/** Recent completed changes, keyed by gallery id, so a cached page cannot undo them. */
const completed = new Map<string, FavoriteSnapshot>();
const COMPLETED_LIMIT = 256;

function remember(gid: string, snapshot: FavoriteSnapshot): void {
  completed.delete(gid);
  completed.set(gid, copySnapshot(snapshot));
  if (completed.size > COMPLETED_LIMIT) {
    const oldest = completed.keys().next().value;
    if (oldest !== undefined) {
      completed.delete(oldest);
    }
  }
}

/** Forget completed changes; tests isolate one gallery session from the next. */
export function resetFavoriteMarks(): void {
  completed.clear();
}

/**
 * Create one gallery's state from its parsed mark.
 *
 * `known` is the page's authority on the mark: signed out, a parsed mark cannot prove the current
 * account's state, so the state stays unknown. When known, a mark means favorited, and no mark
 * means known-unfavorited.
 */
export function createFavoriteState(
  gallery: { gid: string; token: string },
  mark: FavoriteMark | null,
  known = mark !== null,
): FavoriteState {
  const remembered = completed.get(gallery.gid);
  let snapshot: FavoriteSnapshot;
  if (remembered !== undefined) {
    snapshot = copySnapshot(remembered);
  } else if (!known) {
    snapshot = { favorited: null };
  } else if (mark === null) {
    snapshot = { favorited: false };
  } else {
    snapshot = { favorited: true, mark: { ...mark } };
  }
  const changed = createEmitter<FavoriteSnapshot>();

  return {
    gid: gallery.gid,
    token: gallery.token,
    get: () => copySnapshot(snapshot),
    set(folder) {
      snapshot =
        folder === null
          ? { favorited: false }
          : {
              favorited: true,
              mark: { kind: "folder", folder: folder.name, slot: toFavoriteSlot(folder.slot) },
            };
      remember(gallery.gid, snapshot);
      changed.emit(copySnapshot(snapshot));
    },
    subscribe: (listener) => changed.subscribe(listener),
  };
}
