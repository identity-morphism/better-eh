/**
 * The native tagset manager: every set as a switchable chip, then the selected set's name, enable
 * flag and default colour. The form posts its parsed fields back through the page, so a site field
 * the app does not understand survives the save.
 */

import type { TagsetChange } from "../data/my-tags";
import { isChecked } from "../parse/helpers";
import type { MyTagsPage, TagsetState } from "../parse/my-tags";
import { normalizeColor } from "../parse/my-tags";
import { patchUrl } from "../parse/url";
import { buttonEl, el, textInput } from "../ui/dom";
import { createPendingAction } from "../ui/pending-action";
import { showToast } from "../ui/toast";
import type { ViewContext } from "./context";

/** Save the selected tagset through the page's own form. */
export type SaveTagset = (
  tagset: TagsetState,
  change: TagsetChange,
  signal: AbortSignal,
) => Promise<void>;

/** The in-app address of one tagset, preserving the page's other query parameters. */
function tagsetHref(pageUrl: string, id: string): string {
  return patchUrl(pageUrl, { set: { tagset: id } });
}

/**
 * The native tagset manager: every set as a switchable chip, then the selected set's name, enable
 * flag and default colour. The form posts its parsed fields back through the page, so a site field
 * the app does not understand survives the save.
 */
export function tagsetPanel(
  data: MyTagsPage,
  tagset: TagsetState,
  editable: boolean,
  ctx: ViewContext,
  save: SaveTagset,
  trackDirty: (key: string, check: () => boolean) => void,
  reload: () => void,
): HTMLElement {
  const choices = el(
    "div",
    { class: "my-tags-tagsets", role: "group", "aria-label": "Tag sets" },
    ...tagset.choices.map((choice) =>
      el("a", {
        class: "my-tags-tagset-link",
        href: tagsetHref(data.url, choice.id),
        "aria-current": choice.selected ? "page" : null,
        text: choice.label,
      }),
    ),
  );

  const name = textInput({
    class: "field-input my-tags-tagset-name",
    value: tagset.name,
    "aria-label": "Tag set name",
  });
  const enabled = el("input", {
    type: "checkbox",
    class: "my-tags-tagset-enable",
    checked: tagset.enabled ? "checked" : null,
  });
  const useDefault = el("input", {
    type: "checkbox",
    class: "my-tags-tagset-color-default",
    checked: tagset.color === "" ? "checked" : null,
  });
  const color = el("input", {
    type: "color",
    class: "my-tags-tagset-color",
    value: tagset.color === "" ? "#ff8800" : tagset.color,
    "aria-label": "Default colour for this tag set",
    "aria-describedby": "my-tags-tagset-color-hint",
  });
  for (const control of [name, enabled, color, useDefault]) {
    control.disabled = !editable;
  }
  color.disabled = !editable || isChecked(useDefault);
  useDefault.addEventListener("change", () => {
    color.disabled = !editable || isChecked(useDefault);
  });

  const hasEnable = tagset.fields.some((field) => field.name === "tagset_enable");
  const error = el("p", { class: "my-tags-tagset-error", role: "alert" });
  error.hidden = true;
  const saveButton = buttonEl({
    class: "btn btn-primary my-tags-tagset-save",
    text: "Save tag set",
  });

  const pending = createPendingAction();
  const submit = async (change: TagsetChange, message: string): Promise<void> => {
    await pending.run({
      run: () => save(tagset, change, ctx.signal),
      signal: ctx.signal,
      setBusy: (busy) => {
        if (busy) {
          error.hidden = true;
        }
        if (busy) {
          saveButton.setAttribute("aria-disabled", "true");
        } else {
          saveButton.removeAttribute("aria-disabled");
        }
      },
      success: () => {
        showToast(message);
        reload();
      },
      failure: "Could not save the tag set.",
      failed: (text) => {
        error.textContent = text;
        error.hidden = false;
      },
    });
  };

  saveButton.addEventListener(
    "click",
    () => {
      const next = name.value.trim();
      if (next === "") {
        error.textContent = "Enter a tag set name.";
        error.hidden = false;
        name.focus();
        return;
      }
      const renamed = next !== tagset.name.trim();
      void submit(
        {
          enabled: isChecked(enabled),
          color: isChecked(useDefault) ? "" : normalizeColor(color.value),
          ...(renamed ? { name: next } : {}),
        },
        renamed ? "Tag set renamed" : "Tag set saved",
      );
    },
    { signal: ctx.signal },
  );

  trackDirty(
    "tagset",
    () =>
      editable &&
      (name.value.trim() !== tagset.name.trim() ||
        isChecked(enabled) !== tagset.enabled ||
        (isChecked(useDefault) ? "" : normalizeColor(color.value)) !== tagset.color),
  );

  return el(
    "section",
    { class: "settings-section my-tags-tagsets-section", "aria-label": "Tag sets" },
    el("h2", { class: "settings-title", text: "Tag sets" }),
    choices,
    el(
      "div",
      { class: "my-tags-tagset-form" },
      el(
        "label",
        { class: "settings-field my-tags-tagset-name-field" },
        el("span", { text: "Name" }),
        name,
      ),
      hasEnable
        ? el(
            "label",
            { class: "settings-row my-tags-tagset-enable-field" },
            enabled,
            el("span", { text: "Enable flagging and watching for tags in this set" }),
          )
        : null,
      el(
        "div",
        { class: "settings-field my-tags-tagset-color-field" },
        el("span", { text: "Default colour" }),
        el(
          "div",
          { class: "my-tags-tagset-color-row" },
          color,
          el("label", { class: "check" }, useDefault, el("span", { text: "Site default" })),
        ),
      ),
    ),
    el("p", {
      class: "settings-hint",
      id: "my-tags-tagset-color-hint",
      text: "Leave the colour empty for the site default. Tag colours in this set fall back to it.",
    }),
    editable ? el("div", { class: "my-tags-tagset-actions" }, saveButton, error) : null,
  );
}
