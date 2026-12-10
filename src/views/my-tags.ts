/**
 * `/mytags`: the saved user tags with inline editing, plus the form that adds a new one.
 *
 * Writes go through {@link applyMyTag}. Rendering the page also fills the session tag cache, so rows
 * and the add form already know the saved ids and never re-fetch the page to look one up. Anonymous
 * pages (`apiUid = -1`) and pages without credentials render read-only with an escape hatch to the
 * native page.
 */

import type { MyTagChange, MyTagTransports, TagsetChange } from "../data/my-tags";
import {
  applyMyTag,
  cacheUserTags,
  lookupUserTag,
  massUserTags,
  normalizeWeight,
  replaceUserTag,
  saveTagset as saveTagsetRequest,
} from "../data/my-tags";
import type { DocumentOptions } from "../fetch/loader";
import { loader } from "../fetch/loader";
import type { ApiCredentials } from "../parse/gallery";
import { isChecked } from "../parse/helpers";
import type { MyTagsPage, TagsetState, UserTagState } from "../parse/my-tags";
import { normalizeColor } from "../parse/my-tags";
import { nativeUrl } from "../routes/identity";
import { getSettings } from "../settings";
import { parseSearchTerms } from "../tags/model";
import { buttonEl, el, searchInput, textInput } from "../ui/dom";
import { errorText } from "../ui/error-text";
import { pageScaffold } from "../ui/page-scaffold";
import { attachTagCombobox } from "../ui/tag-combobox";
import { countText } from "../ui/text";
import { showToast } from "../ui/toast";
import type { ViewContext } from "./context";

/** Save the selected tagset through the page's own form. */
export type SaveTagset = (
  tagset: TagsetState,
  change: TagsetChange,
  signal: AbortSignal,
) => Promise<void>;

export interface MyTagsViewDeps extends MyTagTransports {
  /** Transport for the tagset form; defaults to the native form POST. */
  saveTagset?: SaveTagset;
  /** Transport for the native mass form; defaults to the real POST. */
  massTag?: (url: string, body: URLSearchParams, signal?: AbortSignal) => Promise<void>;
  /** Transport for changing a row's tag name; defaults to the add-then-remove round trip. */
  replaceTag?: (from: UserTagState, to: string, signal: AbortSignal) => Promise<void>;
  /** Transport for the bulk bar; defaults to the mass form round trip. */
  massTags?: (ids: readonly number[], target: string, signal: AbortSignal) => Promise<void>;
}

/** The in-app address of one tagset, preserving the page's other query parameters. */
function tagsetHref(pageUrl: string, id: string): string {
  const target = new URL(pageUrl);
  target.searchParams.set("tagset", id);
  return target.href;
}

/**
 * The native tagset manager: every set as a switchable chip, then the selected set's name, enable
 * flag and default colour. The form posts its parsed fields back through the page, so a site field
 * the app does not understand survives the save.
 */
function tagsetPanel(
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

  let busy = false;
  const submit = async (change: TagsetChange, message: string): Promise<void> => {
    if (busy) {
      return;
    }
    error.hidden = true;
    busy = true;
    saveButton.disabled = true;
    try {
      await save(tagset, change, ctx.signal);
      if (ctx.signal.aborted) {
        return;
      }
      showToast(message);
      reload();
    } catch (failure) {
      if (ctx.signal.aborted) {
        return;
      }
      error.textContent = errorText(failure, "Could not save the tag set.");
      error.hidden = false;
    } finally {
      busy = false;
      saveButton.disabled = false;
    }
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
      text: "Leave the colour empty for the site default. Tag colours in this set fall back to it.",
    }),
    editable ? el("div", { class: "my-tags-tagset-actions" }, saveButton, error) : null,
  );
}

interface TagInputs {
  node: HTMLElement;
  watched: HTMLInputElement;
  hidden: HTMLInputElement;
  weight: HTMLInputElement;
  colorEnabled: HTMLInputElement;
  color: HTMLInputElement;
}

/** Keep watch/hide exclusive and the colour control editable only while its toggle is on. */
function syncTagInputs(inputs: TagInputs, readOnly: boolean): void {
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
function savedTagName(text: string): string {
  const trimmed = text.trim();
  const term = parseSearchTerms(trimmed)[0];
  if (term === undefined || term.value.trim() === "") {
    return trimmed;
  }
  const ns = term.ns?.id ?? term.nsRaw;
  return ns ? `${ns}:${term.value}` : trimmed;
}

/** Anonymous pages carry `apiuid = -1`; both cases leave no usable write credentials. */
function writableApi(data: MyTagsPage): ApiCredentials | null {
  const api = data.api;
  return api !== null && Number(api.apiUid) > 0 && api.apiKey !== "" ? api : null;
}

function describeTag(tag: UserTagState): string {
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
function sameTagState(state: UserTagState, change: MyTagChange): boolean {
  return (
    change.watched === state.watched &&
    change.hidden === state.hidden &&
    (change.color === null ? "" : normalizeColor(change.color)) === state.color &&
    (change.weight === undefined || normalizeWeight(change.weight) === state.weight)
  );
}

/** The shared control block: watch/hide stay exclusive, colour only applies while enabled. */
function tagInputs(
  tag: UserTagState | null,
  readOnly: boolean,
  signal: AbortSignal,
  bind = true,
): TagInputs {
  const watched = el("input", {
    type: "checkbox",
    class: "my-tags-watch",
    checked: tag?.watched === true ? "checked" : null,
  });
  const hidden = el("input", {
    type: "checkbox",
    class: "my-tags-hide",
    checked: tag?.hidden === true ? "checked" : null,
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
  });
  const initialColor = tag?.color ?? "";
  const colorEnabled = el("input", {
    type: "checkbox",
    class: "my-tags-color-enable",
    checked: initialColor !== "" ? "checked" : null,
  });
  const color = el("input", {
    type: "color",
    class: "my-tags-color",
    value: initialColor === "" ? "#ff8800" : initialColor,
    "aria-label": "Tag colour",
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
function readChange(inputs: TagInputs): MyTagChange {
  const rawWeight = inputs.weight.value.trim();
  return {
    watched: isChecked(inputs.watched),
    hidden: isChecked(inputs.hidden),
    weight: rawWeight === "" ? undefined : Number(rawWeight),
    color: isChecked(inputs.colorEnabled) ? inputs.color.value : null,
  };
}

interface SaveAction {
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
async function runSaveAction({
  button,
  idle,
  busy,
  error,
  failure,
  save,
  onSaved,
}: SaveAction): Promise<void> {
  error.hidden = true;
  button.disabled = true;
  button.textContent = busy;
  try {
    onSaved(await save());
  } catch (cause) {
    error.textContent = errorText(cause, failure);
    error.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = idle;
  }
}

function readOnlyNote(data: MyTagsPage): HTMLElement {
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

/** Render `/mytags`: filter, add form, and one editable row per saved tag. */
export function renderMyTags(
  host: HTMLElement,
  data: MyTagsPage,
  ctx: ViewContext,
  deps?: MyTagsViewDeps,
): void {
  const api = writableApi(data);
  // The page just told us every saved tag's id; the add form and the gallery's tag menu reuse it.
  cacheUserTags(data.tags, data.tagsets?.currentId);
  const load =
    deps?.loadDocument ??
    ((url: string, options: DocumentOptions) => loader.document(url, options));

  const filter = searchInput({
    class: "field-input my-tags-filter",
    placeholder: "Filter tags",
    "aria-label": "Filter tags",
  });
  const toolbar = el(
    "div",
    { class: "my-tags-toolbar" },
    el("label", { class: "field my-tags-filter-field" }, el("span", { text: "Filter" }), filter),
  );

  const list = el("div", { class: "my-tags-list" });
  const noMatch = el("p", {
    class: "my-tags-no-match",
    text: "No tags match this filter.",
  });
  noMatch.hidden = true;

  // The rows never change after render, so the filter walks this snapshot instead of querying the
  // DOM for every keystroke.
  const filterable: Array<{ row: HTMLElement; nameLower: string }> = [];
  const filterRows = (): void => {
    const needle = filter.value.trim().toLowerCase();
    let shown = 0;
    for (const { row, nameLower } of filterable) {
      const match = needle === "" || nameLower.includes(needle);
      row.hidden = !match;
      if (match) {
        shown += 1;
      }
    }
    noMatch.hidden = needle === "" || shown > 0 || data.tags.length === 0;
  };
  filter.addEventListener("input", filterRows, { signal: ctx.signal });

  const dirtyChecks = new Map<string, () => boolean>();
  ctx.setLeaveGuard(() => ![...dirtyChecks.values()].some((check) => check()));

  // A reload rebuilds the page and would discard the unsaved edits the leave guard protects;
  // skip it (saying so) while any row other than the one just saved is dirty.
  const reloadUnlessOtherDirty = (exceptKey?: string): void => {
    for (const [key, check] of dirtyChecks) {
      if (key !== exceptKey && check()) {
        showToast("Done. Unsaved edits on other rows were kept — reload the page when ready.");
        return;
      }
    }
    ctx.reload();
  };

  // One in-flight mutation per row, shared by Save/Change, and bulk actions wait for them:
  // a rename or delete landing mid-save must not resurrect the row.
  let bulkBusy = false;
  const mutatingTags = new Set<number>();

  // Row state is rebuilt on every render, but the controls and save handlers are looked up through
  // the list, so a page of saved tags costs two listeners instead of three or four per row.
  const rowInputs = new WeakMap<HTMLElement, TagInputs>();
  const rowSaves = new WeakMap<HTMLElement, () => Promise<void>>();
  list.addEventListener(
    "change",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      const row = target.closest<HTMLElement>(".my-tags-row");
      const inputs = row === null ? undefined : rowInputs.get(row);
      if (inputs !== undefined) {
        syncTagInputs(inputs, api === null);
      }
    },
    { signal: ctx.signal },
  );
  list.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      if (target.closest(".my-tags-save") === null) {
        return;
      }
      const row = target.closest<HTMLElement>(".my-tags-row");
      if (row !== null) {
        void rowSaves.get(row)?.();
      }
    },
    { signal: ctx.signal },
  );

  const buildAddForm = (credentials: ApiCredentials): HTMLElement => {
    const name = textInput({
      class: "field-input my-tags-add-name",
      placeholder: "namespace:tag",
      "aria-label": "Tag name",
    });
    if (getSettings().tagSuggestions) {
      attachTagCombobox({ input: name, signal: ctx.signal });
    }
    const inputs = tagInputs(null, false, ctx.signal);
    const error = el("p", { class: "my-tags-error", role: "alert" });
    error.hidden = true;
    const submit = buttonEl({
      class: "btn btn-primary my-tags-add-submit",
      type: "submit",
      text: "Add tag",
    });
    const form = el(
      "form",
      { id: "my-tags-add", class: "my-tags-add", autocomplete: "off" },
      el("h2", { class: "my-tags-add-title", text: "Add a tag" }),
      el(
        "div",
        { class: "my-tags-add-fields" },
        el("label", { class: "field my-tags-name-field" }, el("span", { text: "Tag" }), name),
        inputs.node,
      ),
      el("p", {
        class: "my-tags-hint",
        text: "Use the site's namespace:tag form. Weight runs from -99 to 99.",
      }),
      el("div", { class: "my-tags-add-actions" }, submit),
      error,
    );

    let adding = false;
    const add = async (): Promise<void> => {
      if (adding) {
        return;
      }
      const tag = savedTagName(name.value);
      error.hidden = true;
      if (tag === "") {
        error.textContent = "Enter a tag name.";
        error.hidden = false;
        name.focus();
        return;
      }

      adding = true;
      await runSaveAction({
        button: submit,
        idle: "Add tag",
        busy: "Adding…",
        error,
        failure: "Could not save tag.",
        save: async () => {
          const result = await applyMyTag(tag, readChange(inputs), {
            config: credentials,
            myTagsUrl: data.url,
            // The page's own list already carries this tag's id when it is a saved tag.
            existing: lookupUserTag(tag),
            loadDocument: load,
            post: deps?.post,
            addTag: deps?.addTag,
            signal: ctx.signal,
          });
          return result === "added" ? "Tag added to My Tags" : "My Tags updated";
        },
        onSaved: (message) => {
          showToast(message);
          form.reset();
          inputs.weight.value = "10";
          inputs.color.disabled = true;
          // The site assigns the new tag's id; only a fresh page exposes the editable row.
          reloadUnlessOtherDirty();
        },
      });
      adding = false;
    };

    form.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        void add();
      },
      { signal: ctx.signal },
    );
    return form;
  };

  const replaceTag =
    deps?.replaceTag ??
    ((from: UserTagState, to: string, signal: AbortSignal) =>
      replaceUserTag(from, to, {
        myTagsUrl: data.url,
        loadDocument: load,
        addTag: deps?.addTag,
        massTag: deps?.massTag,
        signal,
      }));
  const massTags =
    deps?.massTags ??
    ((ids: readonly number[], target: string, signal: AbortSignal) =>
      massUserTags(ids, target, {
        myTagsUrl: data.url,
        loadDocument: load,
        massTag: deps?.massTag,
        signal,
      }));

  // Bulk actions mirror the site's own mass form: checkboxes pick ids, the select picks a
  // destination set (or Delete removes them from My Tags).
  const selected = new Set<number>();
  const bulkCount = el("span", { class: "my-tags-bulk-count", text: "0 selected" });
  const bulkError = el("p", { class: "my-tags-error my-tags-bulk-error", role: "alert" });
  bulkError.hidden = true;
  const moveTarget = el("select", {
    class: "field-select my-tags-bulk-target",
    "aria-label": "Destination tag set",
  });
  for (const choice of data.tagsets?.choices ?? []) {
    if (choice.id !== data.tagsets?.currentId) {
      moveTarget.append(el("option", { value: choice.id, text: choice.label }));
    }
  }
  const moveButton = buttonEl({ class: "btn btn-small my-tags-move", text: "Move" });
  const deleteButton = buttonEl({ class: "btn btn-small my-tags-delete", text: "Delete" });
  const canMove = moveTarget.options.length > 0;
  moveTarget.hidden = !canMove;
  moveButton.hidden = !canMove;
  const bulk = el(
    "div",
    { class: "my-tags-bulk" },
    bulkCount,
    moveTarget,
    moveButton,
    deleteButton,
    bulkError,
  );
  bulk.hidden = api === null;

  const updateBulk = (): void => {
    bulkCount.textContent = `${selected.size} selected`;
    moveTarget.disabled = selected.size === 0;
    moveButton.disabled = selected.size === 0;
    deleteButton.disabled = selected.size === 0;
  };
  updateBulk();

  list.addEventListener(
    "change",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.classList.contains("my-tags-select")) {
        return;
      }
      const id = Number(target.closest<HTMLElement>(".my-tags-row")?.dataset.tagId);
      if (!Number.isFinite(id)) {
        return;
      }
      if ((target as HTMLInputElement).checked) {
        selected.add(id);
      } else {
        selected.delete(id);
      }
      updateBulk();
    },
    { signal: ctx.signal },
  );

  const runBulk = async (target: string): Promise<void> => {
    const ids = [...selected];
    if (ids.length === 0) {
      return;
    }
    bulkError.hidden = true;
    if (ids.some((id) => mutatingTags.has(id))) {
      bulkError.textContent = "A row is still saving. Try again when it finishes.";
      bulkError.hidden = false;
      return;
    }
    bulkBusy = true;
    moveButton.disabled = true;
    deleteButton.disabled = true;
    try {
      await massTags(ids, target, ctx.signal);
      showToast(target === "0" ? "Tags removed from My Tags" : "Tags moved");
      reloadUnlessOtherDirty();
    } catch (cause) {
      bulkError.textContent = errorText(cause, "Could not update tags.");
      bulkError.hidden = false;
    } finally {
      bulkBusy = false;
      updateBulk();
    }
  };
  moveButton.addEventListener("click", () => void runBulk(moveTarget.value), {
    signal: ctx.signal,
  });
  deleteButton.addEventListener("click", () => void runBulk("0"), { signal: ctx.signal });

  const buildRow = (tag: UserTagState, credentials: ApiCredentials | null): HTMLElement => {
    const inputs = tagInputs(tag, credentials === null, ctx.signal, false);
    const state: UserTagState = { ...tag };
    const summary = el("span", { class: "my-tags-row-state", text: describeTag(state) });
    const name = el("span", { class: "my-tags-row-name", text: tag.name });
    const error = el("p", { class: "my-tags-error", role: "alert" });
    error.hidden = true;

    const select = el("input", {
      type: "checkbox",
      class: "my-tags-select",
      "aria-label": `Select ${tag.name}`,
    });
    select.disabled = credentials === null;

    // EH has no rename call, so the form only collects the new name; `replaceTag` adds it and
    // removes the old entry, and a failure leaves the saved row untouched.
    const renameId = `my-tags-rename-${tag.id}`;
    const renameInput = textInput({
      class: "field-input my-tags-rename-input",
      value: tag.name,
      "aria-label": "Tag to track",
    });
    if (getSettings().tagSuggestions) {
      attachTagCombobox({ input: renameInput, signal: ctx.signal });
    }
    const renameSave = buttonEl({ class: "btn btn-small", type: "submit", text: "Change" });
    const renameCancel = buttonEl({ class: "btn btn-small my-tags-rename-cancel", text: "Cancel" });
    const rename = el(
      "form",
      { id: renameId, class: "my-tags-rename", autocomplete: "off" },
      renameInput,
      renameSave,
      renameCancel,
    );
    rename.hidden = true;
    const renameOpen = buttonEl({
      class: "btn btn-small my-tags-rename-open",
      text: "Change",
      "aria-expanded": "false",
      "aria-controls": renameId,
    });
    renameOpen.hidden = credentials === null;

    const row = el(
      "div",
      {
        class: "my-tags-row",
        "data-tag-id": String(tag.id),
        "data-tag-name": tag.name.toLowerCase(),
      },
      el("div", { class: "my-tags-row-head" }, select, name, summary, renameOpen),
      rename,
      inputs.node,
      error,
    );
    rowInputs.set(row, inputs);
    dirtyChecks.set(`row:${tag.id}`, () => {
      const renameDirty = rename.hidden === false && savedTagName(renameInput.value) !== tag.name;
      return renameDirty || !sameTagState(state, readChange(inputs));
    });

    const closeRename = (focus: boolean): void => {
      rename.hidden = true;
      renameOpen.hidden = credentials === null;
      renameOpen.setAttribute("aria-expanded", "false");
      name.hidden = false;
      renameInput.value = tag.name;
      if (focus) {
        renameOpen.focus();
      }
    };
    renameOpen.addEventListener(
      "click",
      () => {
        rename.hidden = false;
        renameOpen.hidden = true;
        renameOpen.setAttribute("aria-expanded", "true");
        name.hidden = true;
        renameInput.focus();
      },
      { signal: ctx.signal },
    );
    renameCancel.addEventListener("click", () => closeRename(true), { signal: ctx.signal });
    renameInput.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closeRename(true);
        }
      },
      { signal: ctx.signal },
    );

    // Save below shares this lock: a rename landing mid-save would target the old id.
    let mutating = false;
    const changeTag = async (): Promise<void> => {
      if (mutating || bulkBusy) {
        return;
      }
      mutating = true;
      mutatingTags.add(tag.id);
      try {
        const change = readChange(inputs);
        const next: UserTagState = {
          ...state,
          watched: change.watched ?? state.watched,
          hidden: change.hidden ?? state.hidden,
          color: change.color === null ? "" : normalizeColor(change.color),
          weight: change.weight === undefined ? state.weight : normalizeWeight(change.weight),
        };
        await runSaveAction({
          button: renameSave,
          idle: "Change",
          busy: "Changing…",
          error,
          failure: "Could not change tag.",
          save: async () => {
            await replaceTag(next, savedTagName(renameInput.value), ctx.signal);
            return "Tag changed";
          },
          onSaved: (message) => {
            showToast(message);
            reloadUnlessOtherDirty(`row:${tag.id}`);
          },
        });
      } finally {
        mutating = false;
        mutatingTags.delete(tag.id);
      }
    };
    rename.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        void changeTag();
      },
      { signal: ctx.signal },
    );

    if (credentials !== null) {
      const save = buttonEl({ class: "btn btn-small my-tags-save", text: "Save" });
      const actions = el("div", { class: "my-tags-row-actions" }, save);
      row.append(actions);
      const saveRow = async (): Promise<void> => {
        if (mutating || bulkBusy) {
          return;
        }
        mutating = true;
        mutatingTags.add(tag.id);
        const weightBefore = state.weight;
        try {
          await runSaveAction({
            button: save,
            idle: "Save",
            busy: "Saving…",
            error,
            failure: "Could not save tag.",
            save: async () => {
              await applyMyTag(tag.name, readChange(inputs), {
                config: credentials,
                myTagsUrl: data.url,
                existing: state,
                loadDocument: load,
                post: deps?.post,
                addTag: deps?.addTag,
                signal: ctx.signal,
              });
              const rawWeight = inputs.weight.value.trim();
              Object.assign(state, {
                watched: isChecked(inputs.watched),
                hidden: isChecked(inputs.hidden),
                color: isChecked(inputs.colorEnabled) ? normalizeColor(inputs.color.value) : "",
                weight: rawWeight === "" ? state.weight : normalizeWeight(Number(rawWeight)),
              });
              summary.textContent = describeTag(state);
              return "My Tags updated";
            },
            onSaved: (message) => {
              showToast(message);
              // The site orders a set by weight; a reload shows the row where it now belongs.
              if (state.weight !== weightBefore) {
                reloadUnlessOtherDirty(`row:${tag.id}`);
              }
            },
          });
        } finally {
          mutating = false;
          mutatingTags.delete(tag.id);
        }
      };
      rowSaves.set(row, saveRow);
    }

    return row;
  };

  for (const tag of data.tags) {
    const row = buildRow(tag, api);
    filterable.push({ row, nameLower: tag.name.toLowerCase() });
    list.append(row);
  }

  const tagsetSection =
    data.tagsets === null
      ? null
      : tagsetPanel(
          data,
          data.tagsets,
          api !== null,
          ctx,
          deps?.saveTagset ??
            ((tagset, change, signal) => saveTagsetRequest(tagset, change, { signal })),
          (key, check) => {
            dirtyChecks.set(key, check);
          },
          () => reloadUnlessOtherDirty("tagset"),
        );
  const page = el("div", { id: "my-tags", class: "my-tags-page" }, tagsetSection, toolbar);
  if (api === null) {
    page.append(readOnlyNote(data));
  } else {
    page.append(buildAddForm(api), bulk);
  }
  page.append(list);
  if (data.tags.length === 0) {
    page.append(
      el("p", {
        class: "my-tags-empty",
        text: api === null ? "No saved tags." : "No tags yet. Add your first tag above.",
      }),
    );
  }
  page.append(noMatch);

  pageScaffold(host, {
    title: "My Tags",
    summary: [el("span", { class: "my-tags-count", text: countText(data.tags.length, "tag") })],
    signal: ctx.signal,
  });
  host.append(page);
}
