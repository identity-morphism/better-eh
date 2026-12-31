/**
 * The reader's layout menu: page layout, direction and fit, changed where their effect shows.
 *
 * The menu only writes settings; the reader already re-lays itself out when they change.
 */

import { getSettings, onSettingsChange, updateSetting } from "../settings";
import { BOOLEAN_FIELDS, SELECT_FIELDS } from "../settings-schema";
import { buttonEl, el, whenAborted } from "../ui/dom";

export interface LayoutMenu {
  /** Close the menu, reporting whether it was open. */
  close(): boolean;
  /** Step to the next page layout. */
  cycle(): void;
}

interface Choice {
  label: string;
  active: () => boolean;
  apply: () => void;
}

const LAYOUT = SELECT_FIELDS.find((field) => field.key === "readerMode");
const DIRECTION = SELECT_FIELDS.find((field) => field.key === "readingDirection");
const FIT = BOOLEAN_FIELDS.find((field) => field.key === "fitHeight");

export function bindLayoutMenu(
  button: HTMLButtonElement,
  menu: HTMLElement,
  signal: AbortSignal,
): LayoutMenu {
  const groups: Choice[][] = [
    (LAYOUT?.options ?? []).map((option) => ({
      label: option.label,
      active: () => getSettings().readerMode === option.value,
      apply: () => updateSetting("readerMode", option.value as "single"),
    })),
    (DIRECTION?.options ?? []).map((option) => ({
      label: option.label,
      active: () => getSettings().readingDirection === option.value,
      apply: () => updateSetting("readingDirection", option.value as "ltr"),
    })),
    [true, false].map((fit) => ({
      label: fit ? (FIT?.label ?? "Fit height") : "Natural width",
      active: () => getSettings().fitHeight === fit,
      apply: () => updateSetting("fitHeight", fit),
    })),
  ];

  const painters: Array<() => void> = [];
  menu.replaceChildren(
    ...groups.map((choices) =>
      el(
        "div",
        { class: "layout-group" },
        ...choices.map((choice) => {
          const node = buttonEl({ class: "layout-choice", text: choice.label });
          node.addEventListener("click", choice.apply, { signal });
          painters.push(() => node.setAttribute("aria-pressed", String(choice.active())));
          return node;
        }),
      ),
    ),
  );
  const paint = (): void => {
    for (const painter of painters) {
      painter();
    }
  };
  paint();
  whenAborted(signal, onSettingsChange(paint));

  const setOpen = (open: boolean): void => {
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  };
  const close = (): boolean => {
    const wasOpen = !menu.hidden;
    setOpen(false);
    return wasOpen;
  };
  button.addEventListener("click", () => setOpen(menu.hidden === true), { signal });
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Node | null;
      if (!menu.contains(target) && !button.contains(target)) {
        close();
      }
    },
    { signal },
  );

  return {
    close,
    cycle: () => {
      const layouts = groups[0] ?? [];
      const at = layouts.findIndex((choice) => choice.active());
      layouts[(at + 1) % layouts.length]?.apply();
    },
  };
}
