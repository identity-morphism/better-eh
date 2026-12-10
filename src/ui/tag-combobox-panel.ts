/**
 * The combobox portal panel: list, footer hints, exclude toggle and retry button.
 *
 * Extracted from the combobox closure so panel construction has one owner; the closure supplies the
 * toggle/retry reactions and the close cleanup.
 */

import { buttonEl, el } from "./dom";
import { openPopover } from "./popover";
import type { Popover } from "./popover";

export interface ComboboxPanel {
  popover: Popover;
  list: HTMLDivElement;
  countLabel: HTMLSpanElement;
  excludeButton: HTMLButtonElement;
  retryButton: HTMLButtonElement;
}

export interface ComboboxPanelDeps {
  input: HTMLInputElement;
  panelId: string;
  listId: string;
  signal?: AbortSignal;
  onExcludeToggle: () => void;
  onRetry: () => void;
  /** The popover closed (user dismissal or teardown); the combobox clears its panel refs. */
  onClose: (handle: Popover) => void;
  /** The panel opened or closed, for the input's expanded attributes. */
  onExpanded: (expanded: boolean) => void;
}

export function buildComboboxPanel(deps: ComboboxPanelDeps): ComboboxPanel {
  const list = el("div", {
    class: "tag-combobox-list",
    id: deps.listId,
    role: "listbox",
    "aria-label": "Tag suggestions",
  });

  const countLabel = el("span", { class: "tag-combobox-count" });
  const hints = el("span", {
    class: "tag-combobox-hints",
    "aria-hidden": "true",
    text: "↑↓ move · Enter apply · Ctrl/Cmd exclude",
  });

  const excludeButton = buttonEl({
    class: "tag-combobox-exclude tag-combobox-exclude-toggle",
    tabindex: "-1",
    "aria-pressed": "false",
    title: "Apply the next tag as an exclusion (hold Ctrl/Cmd)",
    text: "Exclude",
  });
  excludeButton.addEventListener("pointerdown", (event) => {
    event.preventDefault();
  });
  excludeButton.addEventListener("click", () => {
    deps.onExcludeToggle();
  });

  const retryButton = buttonEl({
    class: "tag-combobox-exclude",
    tabindex: "-1",
    text: "Retry",
    hidden: "hidden",
  });
  retryButton.addEventListener("pointerdown", (event) => {
    event.preventDefault();
  });
  retryButton.addEventListener("click", () => {
    deps.onRetry();
  });

  const footer = el(
    "div",
    { class: "tag-combobox-foot" },
    countLabel,
    el("span", { class: "tag-combobox-actions" }, hints, retryButton, excludeButton),
  );

  let handle: Popover | null = null;
  handle = openPopover({
    content: list,
    anchor: deps.input,
    label: "Tag suggestions",
    className: "tag-combobox",
    // The panel's old minimum; placement widens it to the input when the field is wider.
    minWidth: 360,
    autoFocus: false,
    signal: deps.signal,
    onClose: () => {
      if (handle !== null) {
        deps.onClose(handle);
      }
      deps.onExpanded(false);
    },
  });
  handle.element.id = deps.panelId;
  handle.element.append(footer);
  // Keep presses inside the panel away from page-level handlers, as the manual panel did.
  handle.element.addEventListener("pointerdown", (event) => {
    event.stopPropagation();
  });
  deps.onExpanded(true);

  return { popover: handle, list, countLabel, excludeButton, retryButton };
}
