/**
 * The combobox index loader: cached-first adoption, one in-flight download, retry on next open.
 *
 * Extracted from the combobox closure; the closure owns the index and load state this drives
 * through the callbacks.
 */

import type { TagIndex } from "../tags/db";

export type LoadState = "idle" | "loading" | "ready" | "error";

export interface ComboboxLoaderDeps {
  getIndex(): TagIndex | null;
  loadIndex(): Promise<TagIndex>;
}

export interface ComboboxLoaderCallbacks {
  adopt(index: TagIndex): void;
  setState(state: LoadState): void;
  /** A load finished (ready or error); the caller re-renders. */
  onSettled(): void;
}

export interface ComboboxLoader {
  start(): void;
}

export function createComboboxLoader(
  deps: ComboboxLoaderDeps,
  callbacks: ComboboxLoaderCallbacks,
): ComboboxLoader {
  let loading: Promise<void> | null = null;

  return {
    start() {
      if (loading !== null) {
        return;
      }
      const cached = deps.getIndex();
      if (cached) {
        callbacks.adopt(cached);
        callbacks.setState("ready");
        // Resolves immediately with the cached vocabulary, then refreshes the vocabulary in the
        // background under the same in-flight guard, so reopening the panel does not restart the
        // refresh. A rejection leaves the cached index usable.
        loading = deps
          .loadIndex()
          .catch(() => {
            // Keep the cached vocabulary; the next focus retries.
          })
          .then(() => undefined)
          .finally(() => {
            loading = null;
          });
        return;
      }

      callbacks.setState("loading");
      loading = deps
        .loadIndex()
        .then((built) => {
          callbacks.adopt(built);
          callbacks.setState("ready");
        })
        .catch(() => {
          callbacks.setState("error");
        })
        .finally(() => {
          loading = null;
          callbacks.onSettled();
        });
    },
  };
}
