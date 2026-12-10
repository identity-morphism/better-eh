import { favoriteColor } from "../data/favorites";
import { buttonEl, el, icon, whenAborted } from "./dom";
import { closeFavoriteMenu, favoriteMenuOpenFor, openFavoriteMenu } from "./favmenu-panel";
import type { FavoriteSnapshot, FavoriteState } from "./favorite-state";

/** A star button wired to the favorite menu. */
export function favoriteButton(state: FavoriteState, signal: AbortSignal): HTMLButtonElement {
  const button = buttonEl({
    class: "fav-btn",
    "aria-label": "Favorite",
    "aria-haspopup": "dialog",
    "aria-expanded": "false",
    title: "Favorite",
  });
  const sync = (snapshot: FavoriteSnapshot = state.get()): void => {
    const favorited = snapshot.favorited;
    const folder =
      favorited === true && snapshot.mark.kind === "folder" ? snapshot.mark.folder : null;
    const label = favorited === true ? (folder ?? "Favorited") : "Favorite";
    button.replaceChildren(
      icon("star", favorited === true),
      el("span", { class: "fav-label", text: label }),
    );
    button.classList.toggle("is-favorite", favorited === true);
    // The star takes the folder's colour; a mark without a known slot keeps the star gold.
    button.classList.toggle("has-folder", favorited === true && folder !== null);
    if (favorited === true) {
      button.style.setProperty("--fav-color", favoriteColor(snapshot.mark.slot));
    } else {
      button.style.removeProperty("--fav-color");
    }
    const action =
      favorited === true
        ? "Edit favorite"
        : favorited === false
          ? "Add to favorites"
          : "Favorite folders";
    // The visible folder name is part of the name; the action alone would hide it from speech.
    button.setAttribute("aria-label", `${label}, ${action.toLowerCase()}`);
    button.title = action;
  };
  sync();
  const unsubscribe = state.subscribe(sync);
  whenAborted(signal, unsubscribe);
  button.addEventListener("click", (event) => {
    event.preventDefault();
    if (favoriteMenuOpenFor(button)) {
      closeFavoriteMenu();
      return;
    }
    openFavoriteMenu({ anchor: button, state });
  });
  return button;
}
