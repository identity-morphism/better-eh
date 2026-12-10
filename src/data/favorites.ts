import { DAY_MS } from "../guards";
import { ParseMismatchError } from "../parse/errors";
import { isLoggedIn, memberId } from "../session";
import { galleryPopupUrl, SITE_PATHS, siteUrl } from "../site";
import { LoginRequiredError } from "../transport/errors";
import { postForm } from "../transport/http";
import { loader } from "../transport/loader";
import { waitFor } from "../transport/queue";

export interface FavoriteFolder {
  slot: number;
  name: string;
  color: string;
}

/** Number of favorite folders the site exposes as slots 0..9. */
const FAVORITE_SLOTS = 10;

const FOLDER_COLORS = [
  "#c8c8c8",
  "#ff7b7b",
  "#ffb057",
  "#ffe066",
  "#7ee787",
  "#b6f36b",
  "#63e6e2",
  "#8fa8ff",
  "#c792ea",
  "#ff8fd1",
];

/** Theme colour for one favorite slot; unknown slots use the neutral folder colour. */
function folderColor(slot: number): string {
  return FOLDER_COLORS[slot] ?? "#c8c8c8";
}

/** Paint colour for a favorited surface; a mark without a known slot keeps the star gold. */
export function favoriteColor(slot: number | null): string {
  return slot === null ? "var(--color-star)" : folderColor(slot);
}

const CACHE_TTL = DAY_MS;
let folderCache: { memberId: string; folders: readonly FavoriteFolder[]; at: number } | null = null;

/** The folder read in flight, shared so two mounts cannot open the settings page twice. */
let pendingFolders: { memberId: string; promise: Promise<readonly FavoriteFolder[]> } | null = null;

/** Fetch and cache favorite folder names for the signed-in account. */
export function getFolders(signal?: AbortSignal): Promise<readonly FavoriteFolder[]> {
  const account = memberId();
  if (account === null) {
    return Promise.resolve([]);
  }

  if (folderCache?.memberId === account && Date.now() - folderCache.at < CACHE_TTL) {
    return Promise.resolve(folderCache.folders);
  }
  if (pendingFolders?.memberId === account) {
    // A joiner's abort abandons only its own wait; the shared read runs on for the creator.
    return waitFor(pendingFolders.promise, signal);
  }

  const run = (async (): Promise<readonly FavoriteFolder[]> => {
    // No caller signal on the shared transport: the first caller's abort must not reject the
    // read for joiners. Each caller abandons through `waitFor` instead.
    const { doc } = await loader.document(siteUrl(SITE_PATHS.uconfig), {
      priority: "background",
    });

    const inputs = doc.querySelectorAll('input[name^="favorite_"]');
    if (inputs.length === 0) {
      throw new ParseMismatchError("the page carried no favorite folder slots");
    }

    const names: string[] = [];
    for (let slot = 0; slot < FAVORITE_SLOTS; slot++) {
      const input = doc.querySelector<HTMLInputElement>(`input[name="favorite_${slot}"]`);
      names.push(input?.value.trim() ?? "");
    }

    const folders = Object.freeze(
      names.map((name, slot) =>
        Object.freeze({
          slot,
          name: name || `Folder ${slot}`,
          color: folderColor(slot),
        }),
      ),
    );

    folderCache = { memberId: account, folders, at: Date.now() };
    return folders;
  })();
  pendingFolders = { memberId: account, promise: run };
  const settle = (): void => {
    if (pendingFolders?.promise === run) {
      pendingFolders = null;
    }
  };
  run.then(settle, settle);
  return waitFor(run, signal);
}

/** Throw unless `slot` is one of the site's favorite folder slots. */
function assertFavoriteSlot(slot: number): void {
  if (!Number.isInteger(slot) || slot < 0 || slot >= FAVORITE_SLOTS) {
    throw new RangeError(`Invalid favorite folder slot: ${slot}`);
  }
}

/** Add the gallery to a folder, or remove it when slot is null. */
export async function setFavorite(
  gallery: { gid: string; token: string },
  slot: number | null,
  note = "",
  signal?: AbortSignal,
): Promise<void> {
  if (!isLoggedIn()) {
    throw new LoginRequiredError();
  }
  if (slot !== null) {
    assertFavoriteSlot(slot);
  }

  const url = galleryPopupUrl(gallery.gid, gallery.token, "addfav");
  const body = new URLSearchParams({
    favcat: slot === null ? "favdel" : String(slot),
    favnote: note,
    ...(slot === null ? {} : { apply: "Add to Favorites" }),
    update: "1",
  });

  await postForm(url, body, {
    failure: "Favorite request failed",
    signal,
  });
}

/**
 * Note saved with the gallery's favorite.
 *
 * The gallery page does not render the note, so it is read from the site's own add-favorite dialog.
 * Submitting a favorite without it would blank an existing note on a folder move.
 */
export async function getFavoriteNote(
  gallery: { gid: string; token: string },
  signal?: AbortSignal,
): Promise<string> {
  if (!isLoggedIn()) {
    return "";
  }
  const url = galleryPopupUrl(gallery.gid, gallery.token, "addfav");
  // Fresh every time: the dialog is the only place the note is visible, so a cached copy from
  // before a note edit would post the old text back and overwrite it.
  const { doc } = await loader.document(url, {
    priority: "background",
    signal,
    fresh: true,
  });
  return doc.querySelector<HTMLTextAreaElement>('textarea[name="favnote"]')?.value ?? "";
}

/**
 * Submit the favorites page bulk form.
 *
 * `ddact` carries the operation (`delete` or `fav<slot>`) and every selected gallery repeats under
 * `modifygids[]`, matching the page's own `#favform` submission.
 */
async function submitBulk(
  action: string,
  gids: readonly string[],
  signal?: AbortSignal,
): Promise<void> {
  if (gids.length === 0) {
    return;
  }

  const body = new URLSearchParams({ ddact: action, apply: "Confirm" });
  for (const gid of gids) {
    body.append("modifygids[]", gid);
  }

  await postForm(siteUrl(SITE_PATHS.favorites), body, {
    failure: "Favorite update failed",
    signal,
  });
}

/** Remove the given galleries from favorites. */
export async function deleteFavorites(
  gids: readonly string[],
  signal?: AbortSignal,
): Promise<void> {
  await submitBulk("delete", gids, signal);
}

/** Move the given galleries into one favorite folder. */
export async function moveFavorites(
  gids: readonly string[],
  slot: number,
  signal?: AbortSignal,
): Promise<void> {
  assertFavoriteSlot(slot);
  await submitBulk(`fav${slot}`, gids, signal);
}
