/**
 * The markup shapes and draft registration the site settings form and the userscript panel share,
 * so their labels, hints and classes cannot drift apart.
 */

import { el } from "./dom";
import type { DraftBinding } from "./settings-draft";

/** Register one control's read/write pair with the draft. */
export function bindValue<T>(
  bindings: DraftBinding[],
  key: string,
  read: () => T,
  write: (value: T) => void,
): void {
  bindings.push({ key, read, write });
}

/**
 * The hint paragraph for one control, referenced by `aria-describedby` so screen readers read it
 * with the field instead of as stray text after it. Without a control id there is nothing stable to
 * reference, and the hint then renders without an association.
 */
function hintNode(control: HTMLElement, hint: string): HTMLElement | null {
  if (hint === "" || control.id === "") {
    return null;
  }
  const id = `${control.id}-hint`;
  const existing = control.getAttribute("aria-describedby");
  control.setAttribute("aria-describedby", existing === null ? id : `${existing} ${id}`);
  return el("p", { class: "settings-hint", id, text: hint });
}

/** A stacked label/control/hint field; the hint is omitted when empty. */
export function labeledField(label: string, control: HTMLElement, hint = ""): HTMLElement {
  return el(
    "div",
    { class: "settings-field" },
    el("label", { class: "eyebrow", for: control.id, text: label }),
    control,
    hintNode(control, hint),
  );
}

/** A choice row; a hint stacks under the label, as the userscript panel's toggles do. */
export function labeledRow(label: string, control: HTMLElement, hint = ""): HTMLElement {
  const caption = el("label", { for: control.id, text: label });
  const hintEl = hintNode(control, hint);
  const body =
    hintEl === null ? caption : el("div", { class: "settings-row-text" }, caption, hintEl);
  return el("div", { class: "settings-row" }, control, body);
}
