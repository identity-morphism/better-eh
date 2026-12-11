import type { GalleryIdentity } from "./parse/url";
import { galleryIdentity } from "./parse/url";

/**
 * Where the gallery should land after the reader is left: the page the reader was on.
 *
 * Leaving the reader sets one pending anchor for that gallery, in memory for the tab session only —
 * it never survives a reload, and a reload that cold-boots the gallery simply does not anchor. The
 * next mount of that gallery takes it; an anchor naming another gallery is dropped at that mount
 * instead of leaking into a later visit.
 *
 * The two kinds are the two obligations a mount can owe:
 *
 * - `reader-exit`: land on the left page's thumbnail block if this mount does not already show it; a
 *   mount that shows it keeps the saved-position restore untouched.
 * - `paged-remount`: this gallery already replaced its address to that block's paged address, so the
 *   scroll is still owed even though the block is present — and owed nowhere else if the site
 *   clamped the address and the block never arrives.
 */
export type GalleryAnchor =
  { kind: "reader-exit"; pageNum: number } | { kind: "paged-remount"; pageNum: number };

interface PendingAnchor extends GalleryIdentity {
  anchor: GalleryAnchor;
}

let pending: PendingAnchor | null = null;

/** Leave `anchor` for the gallery at `href` (any of its paged addresses match). */
export function setGalleryAnchor(href: string, anchor: GalleryAnchor): void {
  const identity = galleryIdentity(href);
  if (identity === null || !Number.isFinite(anchor.pageNum) || anchor.pageNum < 1) {
    return;
  }
  pending = { ...identity, anchor: { ...anchor, pageNum: Math.floor(anchor.pageNum) } };
}

/**
 * Take the pending anchor for the gallery at `href`, clearing it.
 *
 * An anchor naming a different gallery is stale the moment this gallery mounts, so taking drops it
 * rather than letting it fire on a later visit.
 */
export function takeGalleryAnchor(href: string): GalleryAnchor | null {
  if (pending === null) {
    return null;
  }
  const taken = pending;
  pending = null;
  const identity = galleryIdentity(href);
  if (identity?.gid !== taken.gid || identity.token !== taken.token) {
    return null;
  }
  return taken.anchor;
}

/** Forget any pending anchor. */
export function resetGalleryAnchor(): void {
  pending = null;
}
