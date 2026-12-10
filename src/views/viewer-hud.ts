/**
 * The reader HUD: counter, file info, nav-button states, and resume recording.
 *
 * Writes are diffed against the last frame so identical HUD states cost no DOM writes. Resume
 * positions are throttled while scrolling a stack, but the latest page always wins.
 */

import { recordProgress } from "../data/library";
import type { ReaderHudState } from "../reader-navigation";
import type { PageData } from "../types";
import { displayTitlePrimary } from "../ui/title";
import type { ViewerShell } from "./viewer-shell";

/** The last HUD payload written to the DOM, so identical frames cost no writes. */
interface WrittenHud {
  page: PageData;
  first: boolean;
  prev: boolean;
  next: boolean;
  last: boolean;
}

/** HUD writer plus resume recorder for one mounted reader. */
export interface ViewerHud {
  /** Apply one navigation HUD state, writing only the fields that changed. */
  apply(state: ReaderHudState): void;
  /** Refresh the counter for `page`; its text stays the site counter, its name says page jump. */
  syncCounter(page: PageData): void;
  /** The page the HUD last wrote, if any. */
  page(): PageData | null;
  /** Write any pending resume position now and drop the throttle timer. */
  flushPending(): void;
}

/** Create the HUD writer bound to the shell elements and the warm callback. */
export function createViewerHud(
  ui: ViewerShell,
  deps: { onWarm: (page: PageData) => void },
): ViewerHud {
  let hudPage: PageData | null = null;
  let hudWritten: WrittenHud | null = null;
  let resumeTimer: number | undefined;
  let resumePage: PageData | null = null;

  // Page turns announce through the status region, throttled so a scrolling stack does not
  // talk over itself; the counter text itself is the button's name, never a live region. A
  // throttled turn still announces on the trailing edge, so the page the reader settles on
  // is the one that gets spoken.
  let lastAnnouncedAt = 0;
  let trailingTimer: number | undefined;
  const syncCounter = (page: PageData): void => {
    ui.elCounter.textContent = page.counterText;
    ui.elCounter.setAttribute("aria-label", `Go to page. Page ${page.counterText}`);
    const now = Date.now();
    const announce = (): void => {
      lastAnnouncedAt = Date.now();
      ui.elStatus.textContent = `Page ${page.counterText}`;
    };
    if (now - lastAnnouncedAt >= 800) {
      announce();
      return;
    }
    window.clearTimeout(trailingTimer);
    trailingTimer = window.setTimeout(
      () => {
        trailingTimer = undefined;
        announce();
      },
      800 - (now - lastAnnouncedAt),
    );
  };

  const flushResume = (): void => {
    if (resumePage === null) {
      return;
    }
    if (resumePage.galleryHref === null) {
      return;
    }
    recordProgress(resumePage.galleryHref, {
      pageUrl: resumePage.viewerUrl,
      pageNum: resumePage.pageNum,
      counterText: resumePage.counterText,
      title: displayTitlePrimary(resumePage.galleryTitle),
    });
  };

  /** Throttle storage writes while scrolling a stack, but always keep the latest page. */
  const rememberPosition = (data: PageData): void => {
    resumePage = data;
    if (resumeTimer !== undefined) {
      return;
    }
    resumeTimer = window.setTimeout(() => {
      resumeTimer = undefined;
      flushResume();
    }, 750);
  };

  return {
    apply(state: ReaderHudState): void {
      const previous = hudWritten;
      if (
        previous !== null &&
        previous.page === state.page &&
        previous.first === state.first &&
        previous.prev === state.prev &&
        previous.next === state.next &&
        previous.last === state.last
      ) {
        return;
      }
      if (previous?.page !== state.page) {
        syncCounter(state.page);
        ui.elFileInfo.textContent = state.page.fileInfo.label;
      }
      if (previous?.first !== state.first) {
        ui.elFirst.disabled = !state.first;
      }
      if (previous?.prev !== state.prev) {
        ui.elPrev.disabled = !state.prev;
      }
      if (previous?.next !== state.next) {
        ui.elNext.disabled = !state.next;
      }
      if (previous?.last !== state.last) {
        ui.elLast.disabled = !state.last;
      }
      hudWritten = {
        page: state.page,
        first: state.first,
        prev: state.prev,
        next: state.next,
        last: state.last,
      };
      if (state.page !== hudPage) {
        hudPage = state.page;
        rememberPosition(state.page);
      }
      deps.onWarm(state.page);
    },
    syncCounter,
    page(): PageData | null {
      return hudPage;
    },
    flushPending(): void {
      if (resumeTimer !== undefined) {
        window.clearTimeout(resumeTimer);
        resumeTimer = undefined;
      }
      if (trailingTimer !== undefined) {
        window.clearTimeout(trailingTimer);
        trailingTimer = undefined;
      }
      flushResume();
    },
  };
}
