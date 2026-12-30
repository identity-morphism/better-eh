/**
 * Landing a gallery mount on the thumbnail block a reader-exit anchor names.
 *
 * The gallery view takes the anchor (`gallery-anchor.ts`) and hands it here with everything the
 * landing needs: the thumb grid, the paged region's live handle, and the shell seams for replacing
 * the address and cancelling the saved-position restore. What happens next depends on the anchor
 * kind (see `GalleryAnchor`): a block already shown is left to the restore unless the paged remount
 * still owes its scroll; a missing block is reached by appending pages in infinite mode — the
 * adjacent block sequentially, a distant block by fetching it directly first (behind a spacer
 * holding the missing pages' height) and backfilling the pages ahead of it — or by replacing to its
 * paged address (re-anchoring as `paged-remount`) in paged mode or when it lies before the shown
 * range.
 */

import type { GalleryAnchor } from "../gallery-anchor";
import { setGalleryAnchor } from "../gallery-anchor";
import { zeroBasedPageUrl } from "../parse/url";
import { el, watchUserInput } from "../ui/dom";
import { requestFrame } from "../ui/frame";
import type { PagedRegionHandle } from "../ui/infinite-scroll";
import type { ViewContext } from "./context";

/** Frames of no growth after which an append landing gives up. */
const STALL_FRAMES = 5;

export interface GalleryAnchorLandingDeps {
  /** The taken anchor this mount owes. */
  anchor: GalleryAnchor;
  /** View lifetime; aborting abandons the landing. */
  signal: AbortSignal;
  /** The rendered thumbnail grid (`data-page` stamped cells). */
  grid: HTMLElement;
  /** This gallery's address, for the paged replacement and its re-anchor. */
  url: string;
  /** Thumbnails per site page, as parsed. */
  pageSize: number;
  /** First reader page the mount shows (its range start, or first thumb label). */
  rangeStart: number;
  /** The paged region behind the grid, or null when the mount has no paging (no thumbs). */
  region: PagedRegionHandle | null;
  navigate: ViewContext["navigate"];
  cancelScrollRestore: ViewContext["cancelScrollRestore"];
}

/** Two frames: the lifecycle's own scroll for this mount settles before the landing moves. */
function afterTwoFrames(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestFrame(() => requestFrame(() => resolve()));
  });
}

/**
 * Land this mount on its anchor's block, unless the anchor kind says the mount already owes
 * nothing. Synchronous decisions (already-shown `reader-exit`, clamped `paged-remount`) return
 * without touching the restore; everything else cancels it and settles asynchronously.
 */
export function landGalleryAnchor({
  anchor,
  signal,
  grid,
  url,
  pageSize,
  rangeStart,
  region,
  navigate,
  cancelScrollRestore,
}: GalleryAnchorLandingDeps): void {
  const blockIndex = Math.floor((anchor.pageNum - 1) / pageSize);
  const blockStart = blockIndex * pageSize + 1;
  const findTile = (): HTMLElement | null =>
    grid.querySelector<HTMLElement>(`[data-page="${blockStart}"]`);

  const present = findTile() !== null;
  if (anchor.kind === "reader-exit" && present) {
    // The mount already shows the block: the saved-position restore owns the scroll.
    return;
  }
  if (anchor.kind === "paged-remount" && !present) {
    // The paged remount arrived without the block (the site clamped the address): give up
    // rather than replacing to the same dead address again.
    return;
  }

  cancelScrollRestore();
  void settle();

  async function settle(): Promise<void> {
    let cancelled = false;
    const stopWatching = watchUserInput(window, () => {
      cancelled = true;
    });
    const alive = (): boolean => !cancelled && !signal.aborted;
    const replaceToBlock = (): void => {
      setGalleryAnchor(url, { kind: "paged-remount", pageNum: anchor.pageNum });
      navigate(zeroBasedPageUrl(url, blockIndex), { replace: true });
    };
    let spacer: HTMLElement | null = null;
    try {
      let tile = findTile();
      const firstIndex = Math.floor((rangeStart - 1) / pageSize);
      if (
        tile === null &&
        blockStart >= rangeStart &&
        blockIndex - firstIndex >= 2 &&
        region !== null
      ) {
        // Distant block: fetch it directly (one request, or none from cache) instead of walking
        // every intermediate page through the queue. A spacer holding the missing pages'
        // estimated height keeps the document layout stable until the backfill inserts them
        // ahead of the target; it shrinks page by page and leaves before the scroll.
        const pageHeight = estimatedPageHeight();
        spacer = el("div", { class: "gallery-anchor-spacer", "aria-hidden": "true" });
        let missing = blockIndex - firstIndex - 1;
        if (pageHeight > 0) {
          spacer.style.height = `${pageHeight * missing}px`;
        }
        grid.append(spacer);
        const targetUrl = zeroBasedPageUrl(url, blockIndex);
        const pending = region.loadPage(targetUrl);
        if (pending === null) {
          // Paged mode has no sentinel to fetch through: replace to the block's address.
          replaceToBlock();
          return;
        }
        await pending;
        tile = findTile();
        let stillFrames = 0;
        let lastCount = grid.children.length;
        while (tile === null && alive()) {
          await afterTwoFrames();
          if (grid.children.length === lastCount) {
            stillFrames += 1;
            if (stillFrames >= STALL_FRAMES) {
              break;
            }
          } else {
            stillFrames = 0;
            lastCount = grid.children.length;
          }
          await (region.loadPage(targetUrl) ?? Promise.resolve(false));
          tile = findTile();
        }
        if (tile === null && region.state()?.failed === true) {
          // The direct fetch failed outright: the paged address is the reliable way there.
          replaceToBlock();
          return;
        }
        for (
          let index = firstIndex + 1;
          tile !== null && index < blockIndex && alive();
          index += 1
        ) {
          const start = index * pageSize + 1;
          if (grid.querySelector(`[data-page="${start}"]`) === null) {
            await backfillPage(index, start);
          }
          missing -= 1;
          if (pageHeight > 0) {
            spacer.style.height = `${pageHeight * Math.max(0, missing)}px`;
          }
        }
      } else if (tile === null && blockStart >= rangeStart) {
        // Adjacent block: appending the next page reaches it directly, so walk sequentially.
        // The first fetch is started here so its null (paged mode) can be told from a refusal:
        // paged mode replaces to the block's address instead of appending toward it.
        let next: Promise<boolean> | null = region?.loadNext() ?? null;
        if (next === null) {
          replaceToBlock();
          return;
        }
        // A refusal can mean the sentinel owns the in-flight page rather than the feed's end, so
        // only give up once several frames pass with the grid unmoved.
        let stillFrames = 0;
        let lastCount = grid.children.length;
        while (tile === null && alive()) {
          const pending = next;
          next = null;
          if (await pending) {
            stillFrames = 0;
            lastCount = grid.children.length;
          } else {
            await afterTwoFrames();
            if (grid.children.length === lastCount) {
              stillFrames += 1;
              if (stillFrames >= STALL_FRAMES) {
                break;
              }
            } else {
              stillFrames = 0;
              lastCount = grid.children.length;
            }
          }
          tile = findTile();
          if (tile === null) {
            next = region?.loadNext() ?? null;
            if (next === null) {
              break;
            }
          }
        }
      }
      if (tile === null && blockStart < rangeStart) {
        replaceToBlock();
        return;
      }
      spacer?.remove();
      spacer = null;
      tile = findTile();
      if (tile !== null && alive()) {
        await afterTwoFrames();
        if (alive()) {
          tile.scrollIntoView({ block: "start" });
        }
      }
    } finally {
      spacer?.remove();
      stopWatching();
    }

    /** Height one shown thumbnail page occupies, for sizing the missing-pages spacer. */
    function estimatedPageHeight(): number {
      const shownPages = Math.max(
        1,
        Math.round(grid.querySelectorAll(".thumb-cell").length / pageSize),
      );
      return grid.getBoundingClientRect().height / shownPages;
    }

    /** Insert one intermediate page ahead of the target block, retrying transient refusals. */
    async function backfillPage(index: number, start: number): Promise<void> {
      const pageUrl = zeroBasedPageUrl(url, index);
      for (let attempt = 0; attempt < STALL_FRAMES && alive(); attempt += 1) {
        const pending = region?.loadPage(pageUrl, String(blockStart)) ?? null;
        if (pending !== null) {
          await pending;
        }
        if (grid.querySelector(`[data-page="${start}"]`) !== null) {
          return;
        }
        await afterTwoFrames();
      }
    }
  }
}
