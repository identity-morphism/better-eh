/**
 * The shared row controls for My Tags: watch, hide, weight, and colour, plus the save-action runner
 * every mutation goes through.
 */

import type { MyTagChange } from "../data/my-tags";
import { normalizeWeight } from "../data/my-tags";
import type { ApiCredentials } from "../parse/helpers";
import { isChecked } from "../parse/helpers";
import type { MyTagsPage, UserTagState } from "../parse/my-tags";
import { normalizeColor } from "../parse/my-tags";
import { nativeUrl } from "../routes/identity";
import { parseSearchTerms } from "../tags/model";
import { el } from "../ui/dom";
import type { PendingAction } from "../ui/pending-action";

export interface TagInputs {
  node: HTMLElement;
  watched: HTMLInputElement;
  hidden: HTMLInputElement;
  weight: HTMLInputElement;
  colorEnabled: HTMLInputElement;
  color: HTMLInputElement;
}

/** Keep watch/hide exclusive and the colour control editable only while its toggle is on. */
export function syncTagInputs(inputs: TagInputs, readOnly: boolean): void {
  if (isChecked(inputs.watched)) {
    inputs.hidden.checked = false;
  } else if (isChecked(inputs.hidden)) {
    inputs.watched.checked = false;
  }
  inputs.color.disabled = readOnly || !isChecked(inputs.colorEnabled);
}

/**
 * A combobox suggestion is search syntax (`f:entry$`, `a:"bob smith$"`); a saved tag name is
 * `female:entry`. Convert the first term before a name is submitted as one.
 */
export function savedTagName(text: string): string {
  const trimmed = text.trim();
  const term = parseSearchTerms(trimmed)[0];
  if (term === undefined || term.value.trim() === "") {
    return trimmed;
  }
  const ns = term.ns?.id ?? term.nsRaw;
  return ns ? `${ns}:${term.value}` : trimmed;
}

/** Anonymous pages carry `apiuid = -1`; both cases leave no usable write credentials. */
export function writableApi(data: MyTagsPage): ApiCredentials | null {
  const api = data.api;
  return api !== null && Number(api.apiUid) > 0 && api.apiKey !== "" ? api : null;
}

export function describeTag(tag: UserTagState): string {
  const parts: string[] = [];
  if (tag.watched) {
    parts.push("Watched");
  }
  if (tag.hidden) {
    parts.push("Hidden");
  }
  parts.push(`Weight ${tag.weight}`);
  if (tag.color !== "") {
    parts.push(tag.color);
  }
  return parts.join(" · ");
}

/** Whether the row controls still match the saved state. */
export function sameTagState(state: UserTagState, change: MyTagChange): boolean {
  return (
    change.watched === state.watched &&
    change.hidden === state.hidden &&
    (change.color === null ? "" : normalizeColor(change.color)) === state.color &&
    (change.weight === undefined || normalizeWeight(change.weight) === state.weight)
  );
}

/** The shared control block: watch/hide stay exclusive, colour only applies while enabled. */
export function tagInputs(
  tag: UserTagState | null,
  readOnly: boolean,
  signal: AbortSignal,
  bind = true,
): TagInputs {
  // Every row repeats these control names; the tag's name is what tells them apart for
  // assistive tech (the add form passes `null` and keeps the bare visible labels).
  const context = tag === null ? null : tag.name;
  const watched = el("input", {
    type: "checkbox",
    class: "my-tags-watch",
    checked: tag?.watched === true ? "checked" : null,
    "aria-label": context === null ? null : `Watched, ${context}`,
  });
  const hidden = el("input", {
    type: "checkbox",
    class: "my-tags-hide",
    checked: tag?.hidden === true ? "checked" : null,
    "aria-label": context === null ? null : `Hidden, ${context}`,
  });
  const weight = el("input", {
    type: "number",
    class: "field-input my-tags-weight",
    min: "-99",
    max: "99",
    step: "1",
    inputmode: "numeric",
    title: "Weight runs from -99 to 99",
    value: String(tag?.weight ?? 10),
    "aria-label": context === null ? null : `Weight for ${context}`,
  });
  const initialColor = tag?.color ?? "";
  const colorEnabled = el("input", {
    type: "checkbox",
    class: "my-tags-color-enable",
    checked: initialColor !== "" ? "checked" : null,
    "aria-label": context === null ? null : `Colour for ${context}`,
  });
  const color = el("input", {
    type: "color",
    class: "my-tags-color",
    value: initialColor === "" ? "#ff8800" : initialColor,
    "aria-label": context === null ? "Tag colour" : `Colour picker for ${context}`,
  });
  color.disabled = readOnly || !isChecked(colorEnabled);
  for (const control of [watched, hidden, weight, colorEnabled]) {
    control.disabled = readOnly;
  }

  const node = el(
    "div",
    { class: "my-tags-fields" },
    el("label", { class: "check" }, watched, el("span", { text: "Watched" })),
    el("label", { class: "check" }, hidden, el("span", { text: "Hidden" })),
    el("label", { class: "field my-tags-weight-field" }, el("span", { text: "Weight" }), weight),
    el("label", { class: "check" }, colorEnabled, el("span", { text: "Colour" })),
    color,
  );

  const inputs = { node, watched, hidden, weight, colorEnabled, color };
  // Rows delegate these three changes to the list so a page of saved tags adds two listeners, not
  // three per row; the add form has no list to delegate to.
  if (bind) {
    for (const control of [watched, hidden, colorEnabled]) {
      control.addEventListener(
        "change",
        () => {
          syncTagInputs(inputs, readOnly);
        },
        { signal },
      );
    }
  }
  return inputs;
}

/** Read the controls into the change the mutation layer expects. */
export function readChange(inputs: TagInputs): MyTagChange {
  const rawWeight = inputs.weight.value.trim();
  return {
    watched: isChecked(inputs.watched),
    hidden: isChecked(inputs.hidden),
    weight: rawWeight === "" ? undefined : Number(rawWeight),
    color: isChecked(inputs.colorEnabled) ? inputs.color.value : null,
  };
}

export interface SaveAction {
  /** One in-flight guard per form/row, owned by the caller so re-entry is refused. */
  pending: PendingAction;
  signal: AbortSignal;
  button: HTMLButtonElement;
  /** Label the button returns to after the request. */
  idle: string;
  busy: string;
  error: HTMLElement;
  failure: string;
  /** Run the mutation and return the toast text for success. */
  save: () => Promise<string>;
  onSaved: (message: string) => void;
}

/** Run one POST-backed save: lock the button, surface failures inline, toast the result. */
export async function runSaveAction({
  pending,
  signal,
  button,
  idle,
  busy: busyText,
  error,
  failure,
  save,
  onSaved,
}: SaveAction): Promise<void> {
  await pending.run({
    run: save,
    signal,
    setBusy: (busy) => {
      if (busy) {
        error.hidden = true;
      }
      // `aria-disabled`, not `disabled`: disabling the clicked Save would drop focus, and the
      // pending-action guard already rejects a second submit while one is running.
      if (busy) {
        button.setAttribute("aria-disabled", "true");
      } else {
        button.removeAttribute("aria-disabled");
      }
      button.textContent = busy ? busyText : idle;
    },
    success: onSaved,
    failure,
    failed: (message) => {
      error.textContent = message;
      error.hidden = false;
    },
  });
}

export function readOnlyNote(data: MyTagsPage): HTMLElement {
  return el(
    "p",
    { class: "my-tags-readonly", role: "status" },
    "Editing is unavailable on this page. ",
    el("a", {
      class: "my-tags-native",
      href: nativeUrl(data.url),
      "data-native": "",
      text: "Open the native My Tags page",
    }),
    ".",
  );
}
