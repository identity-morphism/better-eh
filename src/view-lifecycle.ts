import type { Route } from "./routes/types";
import { closeFavoriteMenu } from "./ui/favmenu-panel";
import type { ScrollAnchor } from "./ui/scroll-restore";
import { trackStickyChrome } from "./ui/sticky";
import { crossFade } from "./ui/view-transition";
import { resetViewMode as resetBodyViewMode } from "./view-mode";

/**
 * Side effects the mount lifecycle performs. Every dependency defaults to the browser globals (or
 * the production helper built on them), following `scroll-restore.ts`: a caller supplies only the
 * overrides it owns, and tests supply fakes for the steps they observe.
 */
export interface ViewLifecycleDeps {
  /** The element views render into; defaults to the shell's `#eh-view` host. */
  host?: () => HTMLElement | null;
  /** Close transient panels owned by the previous view. */
  closePanels?: () => void;
  resetViewMode?: () => void;
  /** Track the sticky chrome in `root`; returns the disposer for the previous mount. */
  trackSticky?: (root: HTMLElement) => () => void;
  scrollTo?: (y: number) => void;
  /** Defer a scroll until after layout, on the shell window's animation frame. */
  scheduleScroll?: (fn: () => void) => void;
  /** Write the mounted route's title on the shell document. */
  setTitle?: (title: string) => void;
  /**
   * Restore a saved position while lazily appended content grows the document. Returns a disposer
   * that stops the retries when the next mount or a user scroll takes over.
   */
  restoreScroll?: (y: number, anchor: ScrollAnchor | null) => () => void;
  /**
   * Run a mount inside the cross-fade that fresh navigations use. Defaults to the production view
   * transition, which runs the mount directly when the document cannot animate it.
   */
  startTransition?: (run: () => void) => void;
}

interface MountRequest {
  route: Route;
  title: string;
  /**
   * A number restores that scroll position after layout, null starts at the top, and omitting it
   * leaves the scroll position alone (error and login mounts do not move the page).
   */
  scrollY?: number | null;
  /** Semantic position saved with `scrollY`; the restore prefers it over the pixel when present. */
  scrollAnchor?: ScrollAnchor | null;
  /** Move focus to the view host after a user-initiated navigation; the cold load stays unfocused. */
  focus?: boolean;
  render: (host: HTMLElement, signal: AbortSignal) => void;
}

export interface ViewLifecycle {
  /**
   * Tear down the previous mount, render the new one and return its abort signal. A cross-faded
   * navigation runs the render on a later task, so the signal is this mount's from the start rather
   * than only once the render lands. Returns null when the host is gone; nothing is rendered or
   * torn down in that case.
   */
  mount(request: MountRequest): AbortSignal | null;
  /** The route the mounted view renders, or null before the first mount. */
  currentRoute(): Route | null;
  /** Register the guard that runs before leaving this view; null clears it. */
  setLeaveGuard(guard: (() => boolean) | null): void;
  /** True when leaving the current view is allowed. */
  guard(): boolean;
  /**
   * Cancel this mount's saved-position restore because the view positions the page itself. Called
   * during render it suppresses the restore this mount is about to start; called after, it stops
   * the active one. Either way it is scoped to this mount and cannot reach the next.
   */
  cancelScrollRestore(): void;
}

/**
 * Own the mount/teardown sequence for the single view host.
 *
 * A mount aborts the previous view, forgets its leave guard and sticky tracker, resets view mode,
 * clears the host, renders, titles the document, starts sticky tracking and restores scroll only
 * when asked. Every path through the app renders through this one sequence.
 */
export function createViewLifecycle({
  host = () => document.getElementById("eh-view"),
  closePanels = closeFavoriteMenu,
  resetViewMode = () => {
    resetBodyViewMode(document.body);
  },
  trackSticky = trackStickyChrome,
  scrollTo = (y: number) => {
    window.scrollTo(0, y);
  },
  scheduleScroll = (fn: () => void) => {
    window.requestAnimationFrame(fn);
  },
  setTitle = (title: string) => {
    document.title = title;
  },
  restoreScroll,
  startTransition = crossFade,
}: ViewLifecycleDeps = {}): ViewLifecycle {
  let controller: AbortController | null = null;
  let stickyDispose: (() => void) | null = null;
  let restoreStop: (() => void) | null = null;
  let restoreSuppressed = false;
  let leaveGuard: (() => boolean) | null = null;
  let current: Route | null = null;

  const performMount = (
    request: MountRequest,
    hostElement: HTMLElement,
    mountController: AbortController,
  ): void => {
    restoreStop?.();
    restoreStop = null;
    // A cancel from an earlier mount must not suppress this mount's restore; a cancel during
    // this mount's own render sets the flag again below.
    restoreSuppressed = false;

    closePanels();
    controller?.abort();
    controller = mountController;
    current = request.route;
    leaveGuard = null;

    resetViewMode();
    stickyDispose?.();
    stickyDispose = null;
    hostElement.replaceChildren();

    request.render(hostElement, mountController.signal);
    setTitle(request.title);
    stickyDispose = trackSticky(hostElement);

    if (request.focus === true) {
      hostElement.focus({ preventScroll: true });
    }

    // Read through a call: the render above may have cancelled via the closure.
    const isSuppressed = (): boolean => restoreSuppressed;
    if (!isSuppressed()) {
      if (typeof request.scrollY === "number") {
        const y = request.scrollY;
        if (y > 0 && restoreScroll) {
          restoreStop = restoreScroll(y, request.scrollAnchor ?? null);
        } else {
          scheduleScroll(() => {
            scrollTo(y);
          });
        }
      } else if (request.scrollY === null) {
        scrollTo(0);
      }
    }
  };

  return {
    mount(request) {
      const hostElement = host();
      if (hostElement === null) {
        return null;
      }
      // Built here rather than in the render step: a cross-fade defers the render to a later task,
      // and the returned signal still has to describe this mount the moment the caller gets it.
      const mountController = new AbortController();

      const run = (): void => {
        performMount(request, hostElement, mountController);
      };
      // Fresh navigations (no saved position to restore) cross-fade so a card's cover can morph
      // into the gallery's. A restore sets its position pixel by pixel, so it mounts directly
      // rather than animating the page out from under the position it is about to take.
      if (request.scrollY !== null) {
        run();
      } else {
        startTransition(run);
      }
      return mountController.signal;
    },

    currentRoute() {
      return current;
    },

    setLeaveGuard(guard) {
      leaveGuard = guard;
    },

    guard() {
      return leaveGuard === null || leaveGuard();
    },

    cancelScrollRestore() {
      if (restoreStop !== null) {
        const stop = restoreStop;
        restoreStop = null;
        stop();
      } else {
        restoreSuppressed = true;
      }
    },
  };
}
