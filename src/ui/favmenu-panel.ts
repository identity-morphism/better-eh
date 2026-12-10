/**
 * The favorite folder picker panel: loading, folder grid, note editing, and the save flow.
 *
 * The star button (`favmenu`) stays a small sync-and-toggle surface; this module owns the
 * one-open-menu state and everything the popover renders.
 */

import { getFavoriteNote, getFolders, setFavorite } from "../data/favorites";
import type { FavoriteFolder } from "../data/favorites";
import { ParseMismatchError } from "../parse/errors";
import { isLoggedIn } from "../session";
import { galleryPopupUrl, SITE_PATHS, siteUrl } from "../site";
import { buttonEl, el } from "./dom";
import type { FavoriteSnapshot, FavoriteState } from "./favorite-state";
import { announceInto } from "./live-region";
import { LOGIN_HREF } from "./login-gate";
import { bindPopover, createMenuTracker } from "./popover";
import type { TrackedMenu } from "./popover";
import { showToast } from "./toast";

export interface FavoriteMenuOptions {
  anchor: HTMLElement;
  /** The one state the button and the view repaint from. */
  state: FavoriteState;
  /** Folder source; tests pass a list without loading `/uconfig.php`. */
  loadFolders?: (signal?: AbortSignal) => Promise<FavoriteFolder[]>;
  /**
   * Saved-note source, read on every open so a save never blanks an unread note; tests pass a value
   * without a request.
   */
  loadNote?: (signal?: AbortSignal) => Promise<string>;
  /** Favorite write; tests pass a recorder instead of posting to the site. */
  save?: (
    gallery: { gid: string; token: string },
    slot: number | null,
    note?: string,
  ) => Promise<void>;
}

const favoriteMenus = createMenuTracker();

/** Close any open favorite menu (used when the underlying view is replaced). */
export function closeFavoriteMenu(): void {
  favoriteMenus.close();
}

/** Whether the open favorite menu is anchored to `anchor` (the star button's toggle check). */
export function favoriteMenuOpenFor(anchor: HTMLElement): boolean {
  return favoriteMenus.isOpenFor(anchor);
}

export interface StatusRegion {
  readonly node: HTMLElement;
  announce(text: string): void;
}

/**
 * The menu's one live region.
 *
 * A node inserted already carrying its text is ignored by assistive tech, so the region is created
 * once when the menu opens and later updates only its text. Mirrors `ui/toast`: a repeated message
 * is blanked for a frame first, or the identical node reads as unchanged.
 */
export function createStatusRegion(): StatusRegion {
  const node = el("div", {
    class: "fav-status",
    role: "status",
    "aria-live": "polite",
    "aria-atomic": "true",
  });
  node.hidden = true;

  const write = (text: string): void => {
    node.textContent = text;
    node.hidden = text === "";
  };

  return {
    node,
    announce(text: string): void {
      announceInto(node, text.trim(), write);
    },
  };
}

function favoriteDot(color: string): HTMLElement {
  const dot = el("span", { class: "fav-dot" });
  dot.style.background = color;
  return dot;
}

/** Whether this folder is where the page says the gallery already sits. */
function isCurrentFavoriteFolder(folder: FavoriteFolder, snapshot: FavoriteSnapshot): boolean {
  if (snapshot.favorited !== true) {
    return false;
  }
  if (snapshot.mark.slot !== null) {
    return folder.slot === snapshot.mark.slot;
  }
  return (
    snapshot.mark.kind === "folder" &&
    folder.name.toLowerCase() === snapshot.mark.folder.trim().toLowerCase()
  );
}

/** Open the folder picker anchored to a favorite button. */
export function openFavoriteMenu(options: FavoriteMenuOptions): void {
  const {
    anchor,
    state,
    loadFolders = getFolders,
    loadNote = (signal?: AbortSignal) => getFavoriteNote(state, signal),
    save = setFavorite,
  } = options;
  const content = el("div");
  const header = el("div", { class: "fav-head" });
  const syncHeader = (): void => {
    const favorited = state.get().favorited;
    header.textContent =
      favorited === true
        ? "Update favorite"
        : favorited === false
          ? "Add to favorites"
          : "Favorites";
  };
  syncHeader();
  const status = createStatusRegion();

  const note = el("textarea", {
    class: "field-input fav-note",
    rows: 2,
    placeholder: "Note (optional)",
    "aria-label": "Favorite note",
  });
  note.hidden = !isLoggedIn();
  const body = el("div", {}, header, status.node, note, content);
  const controller = new AbortController();

  let menu: TrackedMenu | null = null;
  const popover = bindPopover(
    anchor,
    () => ({
      content: body,
      dispose: () => {
        controller.abort();
        favoriteMenus.forget(menu);
      },
    }),
    {
      role: "dialog",
      label: "Favorite folders",
      className: "fav-menu",
      align: "end",
      autoFocus: true,
    },
  );

  menu = favoriteMenus.track({
    anchor,
    close: () => popover.close(),
    isOpen: () => popover.isOpen(),
  });
  popover.open();

  const nativeFavoriteUrl = galleryPopupUrl(state.gid, state.token, "addfav");

  const nativeLink = (label: string): HTMLElement => {
    const link = el(
      "a",
      {
        class: "fav-link",
        href: nativeFavoriteUrl,
        "data-native": "",
        target: "_blank",
        rel: "noopener",
      },
      label,
    );
    return link;
  };

  const renderFolders = (folders: readonly FavoriteFolder[]): void => {
    content.replaceChildren();

    if (!isLoggedIn()) {
      status.announce("Sign in to use favorites.");
      content.append(
        el(
          "a",
          {
            class: "fav-link",
            href: LOGIN_HREF,
            "data-native": "",
          },
          "Sign in",
        ),
      );
      return;
    }

    if (folders.length === 0) {
      status.announce("No favorite folders found.");
      content.append(nativeLink("Open native dialog"));
      return;
    }

    status.announce("");

    const snapshot = state.get();
    const grid = el("div", { class: "fav-grid" });
    for (const folder of folders) {
      const current = isCurrentFavoriteFolder(folder, snapshot);
      grid.append(
        buttonEl(
          {
            class: current ? "fav-item is-current" : "fav-item",
            "aria-current": current ? "true" : null,
            onclick: () => {
              void apply(folder);
            },
          },
          favoriteDot(folder.color),
          el("span", { class: "fav-name", text: folder.name }),
          current ? el("span", { class: "fav-check", "aria-hidden": "true", text: "✓" }) : null,
        ),
      );
    }
    content.append(grid);

    if (snapshot.favorited !== false) {
      content.append(
        buttonEl(
          {
            class: "fav-item fav-remove",
            onclick: () => {
              void apply(null);
            },
          },
          favoriteDot("var(--color-danger)"),
          el("span", { class: "fav-name", text: "Remove from favorites" }),
        ),
      );
    }

    content.append(
      el("a", {
        class: "fav-link",
        href: siteUrl(SITE_PATHS.uconfig),
        "data-native": "",
        target: "_blank",
        rel: "noopener",
        text: "Manage folders",
      }),
    );
  };

  const apply = async (folder: FavoriteFolder | null): Promise<void> => {
    content.replaceChildren();
    status.announce("Saving…");
    try {
      if ((await noteLoad) === null) {
        throw new Error("Could not read the saved note.");
      }
      await save(state, folder === null ? null : folder.slot, note.value.trim());
      state.set(folder);
      syncHeader();
      showToast(folder === null ? "Removed from favorites" : "Added to favorites");
      popover.close();
      // The panel's folder buttons are gone by now, so focus would fall back to <body>.
      anchor.focus();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Favorite update failed.";
      const retry = nativeLink("Retry in native dialog");
      content.replaceChildren(retry);
      status.announce(message);
      popover.reposition();
      // The folder button that held focus is gone; keep the recovery action reachable.
      retry.focus();
    }
  };

  status.announce("Loading folders…");

  // The note has to be known before any folder click can submit it, or a move would blank it, so
  // `apply` waits on this promise; the folder grid renders without waiting.
  // `null` means the read failed, which is not the same as "no note": posting an empty note would
  // erase the saved one, so a move waits and then refuses.
  // The read runs even when this tab believes the gallery is unfavorited: that belief can be a
  // stale completed change from before another tab favorited it, and only the read can tell.
  // Signed out, the default source answers "" without a request.
  const noteLoad: Promise<string | null> = isLoggedIn()
    ? loadNote(controller.signal).catch(() => null)
    : Promise.resolve("");
  void noteLoad.then((savedNote) => {
    if (!controller.signal.aborted && note.value === "" && savedNote !== null) {
      note.value = savedNote;
    }
  });

  void loadFolders(controller.signal)
    .then((folders) => {
      renderFolders(folders);
      popover.reposition();
    })
    .catch((error: unknown) => {
      if (controller.signal.aborted) {
        return;
      }
      const message =
        error instanceof ParseMismatchError
          ? "Could not load favorite folders."
          : error instanceof Error
            ? error.message
            : "Could not load favorite folders.";
      const retry = nativeLink("Open native dialog");
      content.replaceChildren(retry);
      status.announce(message);
      popover.reposition();
      retry.focus();
    });
}
