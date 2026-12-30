import type { ScrollAnchor } from "../ui/scroll-restore";

interface NavigateOptions {
  replace?: boolean;
}

export interface ViewContext {
  signal: AbortSignal;
  /** True when the current entry was pushed from its gallery, so back pops that entry. */
  fromGallery: boolean;
  navigate: (url: string, options?: NavigateOptions) => void;
  /** Replace the current entry's fragment (`url.hash` semantics) without a document load. */
  replaceHash: (hash: string) => void;
  /**
   * Warm a gallery document at prefetch priority after card intent, so the click lands on a cached
   * page. The shell always supplies it and gates it on the data-saver mode; standalone renders pass
   * a no-op.
   */
  warm: (url: string) => void;
  /** Re-run the current route, bypassing the document cache. */
  reload: () => void;
  /**
   * Drop the current route's cached parse. A view calls this after a mutation the cached page still
   * shows, so a later history move refetches instead of restoring the old state.
   */
  invalidate: () => void;
  /**
   * Register a guard that runs before this view is navigated away from. Returning `false` cancels
   * the navigation; pass `null` to clear it.
   */
  setLeaveGuard: (guard: (() => boolean) | null) => void;
  /**
   * Register this view's endless-scroll fetch so a history restore can pull pages one at a time.
   * Returns the unregister for leaving the view; only the latest registration advances.
   */
  registerPageAdvance: (next: () => Promise<boolean>) => () => void;
  /**
   * Register this view's semantic scroll-anchor capture, read by the shell when it saves the
   * current history entry's position. Returns the unregister for leaving the view; only the latest
   * registration captures.
   */
  registerScrollAnchor: (capture: () => ScrollAnchor | null) => () => void;
  /**
   * Cancel the shell's saved-position restore for this mount because the view positions the page
   * itself. Called during render, it also suppresses the restore the mount is about to start, so
   * the two never fight over the scroll position.
   */
  cancelScrollRestore: () => void;
}
