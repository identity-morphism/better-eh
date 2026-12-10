/**
 * The prefetch strip's fixed window: one cell per offset, current page in the middle.
 *
 * Cells are reserved for pages the prefetcher is about to warm, so the rail never resizes or
 * re-centres as one neighbour arrives after the other, and an offset that arrives late keeps its
 * place instead of appending out of page order. Jumping pages therefore changes the labels and
 * states in place rather than rebuilding the rail. Pages from earlier mounts stay readable here: a
 * remount shows already-cached neighbours as ready instead of resetting them to `queued`.
 */

import { isImageReady } from "../fetch/images";
import type { PrefetchPlan, PrefetchSlot } from "../fetch/prefetch";
import { getSettings } from "../settings";
import { shouldSaveData } from "../transport/connection";
import type { PageData } from "../types";
import type { PrefetchStripEntry } from "../ui/prefetch-strip";
import { createPrefetchStrip } from "../ui/prefetch-strip";

const PREFETCH_STATE_TEXT: Record<PrefetchSlot["image"], string> = {
  current: "current page",
  loading: "downloading image",
  ready: "image ready",
  failed: "image failed",
  skipped: "over budget",
};

/**
 * Pages seen in recent prefetch windows, so a remount can show already-cached neighbours as ready
 * instead of resetting them to `queued` while the new prefetcher repeats its cache hit.
 */
let lastPrefetchWindow: { galleryHref: string | null; pages: Map<number, PageData> } | null = null;

/** Forget the pages remembered for the next mount, as when a reader session ends. */
export function resetPrefetchMemory(): void {
  lastPrefetchWindow = null;
}

/** Build the strip entries for one prefetcher window under `plan`. */
function buildStripEntries(
  slots: readonly PrefetchSlot[],
  initialPage: PageData,
  plan: PrefetchPlan,
): PrefetchStripEntry[] {
  const byOffset = new Map(slots.map((slot) => [slot.offset, slot]));
  const current = byOffset.get(0)?.page ?? initialPage;
  const depth = getSettings().prefetchCount;
  const warming = depth >= 1 && !shouldSaveData(getSettings().dataSaver);
  const total = current.totalPages ?? Number.NaN;
  const lastFromHref = Number.parseInt(
    /-([\d]+)(?:[/?#]|$)/.exec(current.lastHref ?? "")?.[1] ?? "",
    10,
  );
  const last = Number.isFinite(total)
    ? total
    : Number.isFinite(lastFromHref)
      ? lastFromHref
      : Number.POSITIVE_INFINITY;
  // The window is symmetric around the current page, so the white marker never moves when the
  // plan grows or shrinks. Pages that do not exist, or that the policy left out of the asymmetric
  // plan, keep their slot but render nothing.
  const reach =
    warming && Number.isFinite(current.pageNum) ? Math.max(plan.forward, plan.backward) : 0;
  const offsets: number[] = [];
  for (let offset = -reach; offset <= reach; offset++) {
    offsets.push(offset);
  }

  return offsets.map((offset) => {
    const number = current.pageNum + offset;
    const planned = offset >= -plan.backward && offset <= plan.forward;
    const toward = offset > 0 ? current.nextHref !== null : current.prevHref !== null;
    const exists =
      offset === 0 || (toward && Number.isFinite(number) && number >= 1 && number <= last);
    if (!exists || !planned) {
      return { offset, label: "", title: "", state: "empty" };
    }
    const slot = byOffset.get(offset);
    if (slot === undefined) {
      // A page warmed on the previous mount still has its decoded image; report it as ready
      // rather than flapping through `queued` until the new prefetcher repeats the cache hit.
      const carried =
        lastPrefetchWindow?.galleryHref === current.galleryHref
          ? lastPrefetchWindow.pages.get(number)
          : undefined;
      if (carried?.imgSrc && isImageReady(carried.imgSrc)) {
        return {
          offset,
          label: String(number),
          title: `Page ${carried.counterText} — ${PREFETCH_STATE_TEXT.ready}`,
          state: "ready",
        };
      }
      return {
        offset,
        label: String(number),
        title: `Page ${number} — waiting`,
        state: "queued",
      };
    }
    const page = slot.page;
    const label = page !== null ? String(page.pageNum) : String(number);
    const where = page !== null ? `Page ${page.counterText}` : `Page ${label}`;
    return {
      offset,
      label,
      title: `${where} — ${PREFETCH_STATE_TEXT[slot.image]}`,
      state: slot.image,
    };
  });
}

/** Remember one delivered window so the next mount can label its carried pages. */
function rememberWindow(slots: readonly PrefetchSlot[], initialPage: PageData): void {
  const current = slots.find((slot) => slot.offset === 0)?.page ?? initialPage;
  if (lastPrefetchWindow?.galleryHref !== current.galleryHref) {
    lastPrefetchWindow = { galleryHref: current.galleryHref, pages: new Map() };
  }
  const window = lastPrefetchWindow;
  window.pages.set(current.pageNum, current);
  for (const slot of slots) {
    if (slot.page !== null) {
      window.pages.set(slot.page.pageNum, slot.page);
    }
  }
  // Only the pages a window can show matter; drop the rest so long galleries stay bounded.
  const keep = Math.max(getSettings().prefetchCount, 1) + 1;
  for (const number of window.pages.keys()) {
    if (Math.abs(number - current.pageNum) > keep) {
      window.pages.delete(number);
    }
  }
}

/** The mounted strip: subscription lifecycle plus window memory. */
export interface ViewerStrip {
  /** Subscribe to window changes; a second call while subscribed is a no-op. */
  start(
    subscribe: (listener: (slots: readonly PrefetchSlot[]) => void) => () => void,
    plan: () => PrefetchPlan,
  ): void;
  /** Unsubscribe and stop the strip animation. */
  stop(): void;
}

/** Create the strip bound to its rail element and the mount's initial page. */
export function createViewerStrip(elPrefetch: HTMLElement, initialPage: PageData): ViewerStrip {
  const strip = createPrefetchStrip(elPrefetch);
  let unsubscribe: (() => void) | null = null;

  return {
    start(subscribe, plan): void {
      if (unsubscribe !== null) {
        return;
      }
      unsubscribe = subscribe((slots) => {
        strip.update(buildStripEntries(slots, initialPage, plan()));
        rememberWindow(slots, initialPage);
      });
    },
    stop(): void {
      unsubscribe?.();
      unsubscribe = null;
      strip.stop();
    },
  };
}
