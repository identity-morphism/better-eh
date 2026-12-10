import type { GalleryPost } from "../data/gallery-actions";
import { rateGallery } from "../data/gallery-actions";
import type { GalleryApiConfig, GalleryRating } from "../types";
import { buttonEl, el, whenAborted } from "./dom";
import { createPendingAction } from "./pending-action";
import { HALF_STEPS, halfClass, litHalves, starGlyphs } from "./stars";
import { countText } from "./text";
import { showToast } from "./toast";

/** Inputs for {@link ratingControl}. */
interface RatingControlOptions {
  config: GalleryApiConfig;
  rating: GalleryRating;
  post?: GalleryPost;
  signal: AbortSignal;
  /** Called after the server accepts a rating, so the cached gallery can be refreshed. */
  onRated?: () => void;
}

/** Milliseconds the confirmation stays up before the average returns. */
const CONFIRM_MS = 2200;

/** Milliseconds the failure message stays up before the average returns. */
const FAILURE_MS = 3000;

function averageLabel(rating: GalleryRating): string {
  return rating.average === null ? "Not yet rated" : `Average: ${rating.average.toFixed(2)}`;
}

/** The half-star index (1–10) as text: "0.5", "3", "4.5". */
function halfText(half: number): string {
  return (half / 2).toFixed(1).replace(/\.0$/u, "");
}

/**
 * Five-star control split into ten half targets, the granularity the site accepts. Hovering or
 * focusing a half previews the rating up to it; a click posts it. Semantically one radio group:
 * exactly the viewer's own rating is checked, one target is tabbable (roving tabindex), and the
 * arrow keys move through the halves previewing as they go; Enter or Space posts the focused one.
 */
export function ratingControl(options: RatingControlOptions): HTMLElement {
  const { config, rating, post, signal } = options;
  const label = el("span", {
    class: "rating-label",
    role: "status",
    text: averageLabel(rating),
  });
  const count = el("span", {
    class: "rating-count",
    text: rating.votes === null ? "" : countText(rating.votes, "vote"),
  });
  const stars = el("div", {
    class: "rating-stars",
    role: "radiogroup",
    "aria-label": "Rate this gallery",
  });
  /** One half cell per point on the scale, painted as filled or empty. */
  const cells: HTMLElement[] = [];
  /** Buttons and the half-cell range each one owns; coarse pointers own two cells per button. */
  const targets: { button: HTMLButtonElement; last: number }[] = [];
  const ratingAction = createPendingAction();
  let resetTimer: number | undefined;
  let current = rating.user;

  /** What the stars rest on: the viewer's rating, else the gallery average (as the site shows). */
  const restingValue = (): number | null => current ?? rating.average;

  /**
   * Publish the checked radio and the roving tab stop from the viewer's own rating. A target is
   * checked only when the rating ends exactly at its last half (a coarse whole-star button owns two
   * halves, so a half-star rating checks none of them). The tab stop sits on the checked target,
   * else on the first target covering the rating, else on the first target.
   */
  const syncChecked = (): void => {
    const filled = current === null ? 0 : litHalves(current);
    const checked = targets.find((target) => target.last + 1 === filled);
    // A target the user arrowed to keeps the tab stop while it holds focus.
    const focused = targets.find((target) => target.button === document.activeElement);
    const tabbable =
      focused ??
      checked ??
      (current === null
        ? targets[0]
        : (targets.find((target) => target.last >= filled - 1) ?? targets.at(-1)));
    for (const target of targets) {
      target.button.setAttribute("aria-checked", target === checked ? "true" : "false");
      target.button.tabIndex = target === tabbable ? 0 : -1;
    }
  };

  /** Fill the first `value * 2` halves and re-publish the checked state from `current`. */
  const paint = (value: number | null): void => {
    const filled = value === null ? 0 : litHalves(value);
    cells.forEach((cell, index) => {
      cell.classList.toggle("is-on", index < filled);
    });
    syncChecked();
  };

  const setValue = (value: number | null): void => {
    current = value;
    paint(value);
  };

  const preview = (half: number): void => {
    if (!ratingAction.busy) {
      paint(half / 2);
    }
  };

  const unpreview = (): void => {
    if (!ratingAction.busy) {
      paint(restingValue());
    }
  };

  const destroy = (): void => {
    if (resetTimer !== undefined) {
      window.clearTimeout(resetTimer);
    }
  };

  const submit = (starCount: number): void => {
    const previous = current;
    void ratingAction.run({
      run: () => rateGallery(config, starCount, { post }),
      signal,
      setBusy: (busy) => {
        // Disabling the targets would drop focus to <body> as soon as one is clicked. The action's
        // guard already rejects a second submission, so expose the wait instead.
        if (busy) {
          stars.setAttribute("aria-busy", "true");
          // Announce the wait without disabling: disabling the focused target drops focus.
          for (const target of targets) {
            target.button.setAttribute("aria-disabled", "true");
          }
          label.textContent = "Saving…";
          paint(starCount);
        } else {
          stars.removeAttribute("aria-busy");
          for (const target of targets) {
            target.button.removeAttribute("aria-disabled");
          }
        }
      },
      success: (result) => {
        label.textContent = "Thanks for rating!";
        if (result.votes !== null) {
          count.textContent = countText(result.votes, "vote");
        }
        setValue(result.user ?? starCount);
        options.onRated?.();
        destroy();
        resetTimer = window.setTimeout(() => {
          label.textContent = averageLabel({
            ...rating,
            average: result.average ?? rating.average,
            user: result.user ?? starCount,
          });
        }, CONFIRM_MS);
      },
      failure: "Something went wrong.",
      failed: (message) => {
        // Put the rejected rating back: the server did not accept it. The message is temporary so
        // the average (or "Not yet rated") comes back instead of being replaced for good.
        current = previous;
        paint(restingValue());
        label.textContent = "Rating failed.";
        destroy();
        resetTimer = window.setTimeout(() => {
          label.textContent = averageLabel(rating);
        }, FAILURE_MS);
        showToast(message);
      },
    });
  };

  // `any-pointer` keeps touch working on hybrid laptops, where the primary pointer is still a
  // mouse and `(pointer: coarse)` would leave the untappable half targets in place.
  const coarse =
    typeof window.matchMedia === "function" && window.matchMedia("(any-pointer: coarse)").matches;

  if (coarse) {
    // Ten 10px half targets cannot be hit on touch (WCAG 2.5.8). One 24px button per star still
    // paints halves -- the average and the user's own rating -- but a tap rates whole stars.
    for (let star = 1; star <= 5; star++) {
      const text = `Rate ${star} ${star === 1 ? "star" : "stars"}`;
      const button = buttonEl({
        class: "rating-star",
        title: text,
        "aria-label": text,
        role: "radio",
        "aria-checked": "false",
        tabindex: "-1",
        onfocusin: () => preview(star * 2),
        onclick: () => {
          submit(star);
        },
      });
      const firstCell = (star - 1) * 2;
      for (let offset = 0; offset < 2; offset++) {
        const cell = el("span", { class: halfClass(firstCell + offset + 1) });
        cell.append(...starGlyphs());
        cells.push(cell);
        button.append(cell);
      }
      targets.push({ button, last: firstCell + 1 });
      stars.append(button);
    }
  } else {
    // Two adjacent targets share each star glyph, so a half can be chosen exactly.
    for (let half = 1; half <= HALF_STEPS; half++) {
      const value = half / 2;
      const text = `Rate ${halfText(half)} ${value === 1 ? "star" : "stars"}`;
      const button = buttonEl({
        class: halfClass(half),
        title: text,
        "aria-label": text,
        role: "radio",
        "aria-checked": "false",
        tabindex: "-1",
        onpointerenter: () => preview(half),
        onfocusin: () => preview(half),
        onclick: () => {
          submit(half / 2);
        },
      });
      button.append(...starGlyphs());
      cells.push(button);
      targets.push({ button, last: half - 1 });
      stars.append(button);
    }
  }
  // Arrows move the single tab stop (and preview via focus); only Enter/Space posts, so a
  // keyboard sweep across the halves does not fire a rating per step.
  stars.addEventListener("keydown", (event) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    const home = event.key === "Home";
    const end = event.key === "End";
    if (step === 0 && !home && !end) {
      return;
    }
    const activeIndex = targets.findIndex(
      (target) => target.button === event.target || target.button.contains(event.target as Node),
    );
    if (activeIndex < 0) {
      return;
    }
    event.preventDefault();
    const next = home
      ? targets[0]
      : end
        ? targets.at(-1)
        : targets[(activeIndex + step + targets.length) % targets.length];
    if (next === undefined) {
      return;
    }
    // The tab stop follows the arrowed-to target until a commit re-publishes it.
    for (const target of targets) {
      target.button.tabIndex = target === next ? 0 : -1;
    }
    next.button.focus();
  });
  stars.addEventListener("pointerleave", unpreview);
  stars.addEventListener("focusout", (event) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !stars.contains(next)) {
      unpreview();
    }
  });
  // The average is display-only; only the viewer's own rating reads as checked.
  paint(restingValue());

  whenAborted(signal, destroy);

  return el(
    "div",
    { class: "rating-control" },
    stars,
    el("span", { class: "rating-meta" }, label, count),
  );
}
