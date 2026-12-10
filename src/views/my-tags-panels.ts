/**
 * The My Tags panels whose state lives across rows: the add form, the bulk bar, and the per-tag
 * editable rows.
 */

import type { GalleryPost } from "../data/gallery-actions";
import { applyMyTag, lookupUserTag, normalizeWeight } from "../data/my-tags";
import type { ApiCredentials } from "../parse/helpers";
import { isChecked } from "../parse/helpers";
import type { TagsetChoice, UserTagState } from "../parse/my-tags";
import { normalizeColor } from "../parse/my-tags";
import { getSettings } from "../settings";
import type { DocumentOptions, HtmlResponse } from "../transport/loader";
import { buttonEl, el, textInput } from "../ui/dom";
import { createPendingAction } from "../ui/pending-action";
import { attachTagCombobox } from "../ui/tag-combobox";
import { showToast } from "../ui/toast";
import type { TagInputs } from "./my-tags-fields";
import {
  describeTag,
  readChange,
  runSaveAction,
  sameTagState,
  savedTagName,
  tagInputs,
} from "./my-tags-fields";

/** Fetch the page that holds the saved tag ids. */
export type LoadDocument = (url: string, options: DocumentOptions) => Promise<HtmlResponse>;

/** Everything the add form needs from the mount. */
export interface AddFormDeps {
  credentials: ApiCredentials;
  pageUrl: string;
  signal: AbortSignal;
  load: LoadDocument;
  post?: GalleryPost | undefined;
  addTag?:
    ((url: string, body: URLSearchParams, signal?: AbortSignal) => Promise<void>) | undefined;
  /** Called after a successful add, when the reload guard has been consulted. */
  onAdded: () => void;
}

/** The form that adds one tag: a combobox name plus the shared field block. */
export function buildAddForm(deps: AddFormDeps): HTMLElement {
  const name = textInput({
    class: "field-input my-tags-add-name",
    placeholder: "namespace:tag",
    "aria-label": "Tag name",
  });
  if (getSettings().tagSuggestions) {
    attachTagCombobox({ input: name, signal: deps.signal });
  }
  const inputs = tagInputs(null, false, deps.signal);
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

  const pending = createPendingAction();
  const add = async (): Promise<void> => {
    if (pending.busy) {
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

    await runSaveAction({
      pending,
      signal: deps.signal,
      button: submit,
      idle: "Add tag",
      busy: "Adding…",
      error,
      failure: "Could not save tag.",
      save: async () => {
        const result = await applyMyTag(tag, readChange(inputs), {
          config: deps.credentials,
          myTagsUrl: deps.pageUrl,
          // The page's own list already carries this tag's id when it is a saved tag.
          existing: lookupUserTag(tag),
          loadDocument: deps.load,
          post: deps.post,
          addTag: deps.addTag,
          signal: deps.signal,
        });
        return result === "added" ? "Tag added to My Tags" : "My Tags updated";
      },
      onSaved: (message) => {
        showToast(message);
        form.reset();
        inputs.weight.value = "10";
        inputs.color.disabled = true;
        // The site assigns the new tag's id; only a fresh page exposes the editable row.
        deps.onAdded();
      },
    });
  };

  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      void add();
    },
    { signal: deps.signal },
  );
  return form;
}

/** Everything the bulk bar needs from the mount. */
export interface BulkBarDeps {
  choices: readonly TagsetChoice[];
  currentId: string | undefined;
  editable: boolean;
  list: HTMLElement;
  signal: AbortSignal;
  /** Whether a row save or rename is still in flight for `id`. */
  isMutating: (id: number) => boolean;
  run: (ids: readonly number[], target: string, signal: AbortSignal) => Promise<void>;
  onDone: () => void;
}

/** The bulk bar element plus its busy flag, which rows consult before mutating. */
export interface BulkBar {
  node: HTMLElement;
  busy(): boolean;
}

/**
 * Bulk actions mirror the site's own mass form: checkboxes pick ids, the select picks a destination
 * set (or Delete removes them from My Tags).
 */
export function buildBulkBar(deps: BulkBarDeps): BulkBar {
  let busy = false;
  const selected = new Set<number>();
  const bulkCount = el("span", { class: "my-tags-bulk-count", text: "0 selected" });
  const bulkError = el("p", { class: "my-tags-error my-tags-bulk-error", role: "alert" });
  bulkError.hidden = true;
  const moveTarget = el("select", {
    class: "field-select my-tags-bulk-target",
    "aria-label": "Destination tag set",
  });
  for (const choice of deps.choices) {
    if (choice.id !== deps.currentId) {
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
  bulk.hidden = !deps.editable;

  const updateBulk = (): void => {
    bulkCount.textContent = `${selected.size} selected`;
    moveTarget.disabled = selected.size === 0;
    moveButton.disabled = selected.size === 0;
    deleteButton.disabled = selected.size === 0;
  };
  updateBulk();

  deps.list.addEventListener(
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
    { signal: deps.signal },
  );

  const runBulk = async (button: HTMLButtonElement, target: string): Promise<void> => {
    const ids = [...selected];
    if (ids.length === 0) {
      return;
    }
    bulkError.hidden = true;
    if (ids.some((id) => deps.isMutating(id))) {
      bulkError.textContent = "A row is still saving. Try again when it finishes.";
      bulkError.hidden = false;
      return;
    }
    busy = true;
    moveButton.disabled = true;
    deleteButton.disabled = true;
    try {
      await deps.run(ids, target, deps.signal);
      showToast(target === "0" ? "Tags removed from My Tags" : "Tags moved");
      deps.onDone();
    } catch (cause) {
      bulkError.textContent = cause instanceof Error ? cause.message : "Could not update tags.";
      bulkError.hidden = false;
    } finally {
      busy = false;
      updateBulk();
      // Disabling the clicked button dropped its focus to <body>; put it back where the
      // action left it (the same button if it survived, else the first row's select box),
      // unless the user has since tabbed somewhere themselves.
      if (document.activeElement === document.body) {
        if (button.isConnected && !button.disabled) {
          button.focus();
        } else {
          deps.list.querySelector<HTMLElement>(".my-tags-select")?.focus();
        }
      }
    }
  };
  moveButton.addEventListener("click", () => void runBulk(moveButton, moveTarget.value), {
    signal: deps.signal,
  });
  deleteButton.addEventListener("click", () => void runBulk(deleteButton, "0"), {
    signal: deps.signal,
  });

  return {
    node: bulk,
    busy: () => busy,
  };
}

/** Everything a row builder needs from the mount. */
export interface RowBuilderDeps {
  credentials: ApiCredentials | null;
  pageUrl: string;
  signal: AbortSignal;
  load: LoadDocument;
  post?: GalleryPost | undefined;
  addTag?:
    ((url: string, body: URLSearchParams, signal?: AbortSignal) => Promise<void>) | undefined;
  replaceTag: (from: UserTagState, to: string, signal: AbortSignal) => Promise<void>;
  /** Whether a bulk action is in flight; rows refuse to mutate underneath one. */
  bulkBusy: () => boolean;
  /** Tags with a save or rename in flight, shared with the bulk bar. */
  mutatingTags: Set<number>;
  onReload: (exceptKey?: string) => void;
  registerInputs: (row: HTMLElement, inputs: TagInputs) => void;
  registerSave: (row: HTMLElement, save: () => Promise<void>) => void;
  registerDirty: (key: string, check: () => boolean) => void;
}

/** Build one editable row per saved tag; the mount registers its controls and dirty check. */
export function createRowBuilder(deps: RowBuilderDeps): (tag: UserTagState) => HTMLElement {
  const credentials = deps.credentials;
  return (tag: UserTagState): HTMLElement => {
    const inputs = tagInputs(tag, credentials === null, deps.signal, false);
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
      "aria-label": `New name for ${tag.name}`,
    });
    if (getSettings().tagSuggestions) {
      attachTagCombobox({ input: renameInput, signal: deps.signal });
    }
    const renameSave = buttonEl({
      class: "btn btn-small",
      type: "submit",
      text: "Change",
      "aria-label": `Change confirmed — ${tag.name}`,
    });
    const renameCancel = buttonEl({
      class: "btn btn-small my-tags-rename-cancel",
      text: "Cancel",
      "aria-label": `Cancel rename of ${tag.name}`,
    });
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
      "aria-label": `Change name — ${tag.name}`,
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
    deps.registerInputs(row, inputs);
    deps.registerDirty(`row:${tag.id}`, () => {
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
      { signal: deps.signal },
    );
    renameCancel.addEventListener("click", () => closeRename(true), { signal: deps.signal });
    renameInput.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closeRename(true);
        }
      },
      { signal: deps.signal },
    );

    // Save below shares this lock: a rename landing mid-save would target the old id.
    const pending = createPendingAction();
    const changeTag = async (): Promise<void> => {
      if (pending.busy || deps.bulkBusy()) {
        return;
      }
      deps.mutatingTags.add(tag.id);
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
          pending,
          signal: deps.signal,
          button: renameSave,
          idle: "Change",
          busy: "Changing…",
          error,
          failure: "Could not change tag.",
          save: async () => {
            await deps.replaceTag(next, savedTagName(renameInput.value), deps.signal);
            return "Tag changed";
          },
          onSaved: (message) => {
            showToast(message);
            deps.onReload(`row:${tag.id}`);
          },
        });
      } finally {
        deps.mutatingTags.delete(tag.id);
      }
    };
    rename.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        void changeTag();
      },
      { signal: deps.signal },
    );

    if (credentials !== null) {
      const save = buttonEl({
        class: "btn btn-small my-tags-save",
        text: "Save",
        "aria-label": `Save ${tag.name}`,
      });
      const actions = el("div", { class: "my-tags-row-actions" }, save);
      row.append(actions);
      const saveRow = async (): Promise<void> => {
        if (pending.busy || deps.bulkBusy()) {
          return;
        }
        deps.mutatingTags.add(tag.id);
        const weightBefore = state.weight;
        try {
          await runSaveAction({
            pending,
            signal: deps.signal,
            button: save,
            idle: "Save",
            busy: "Saving…",
            error,
            failure: "Could not save tag.",
            save: async () => {
              await applyMyTag(tag.name, readChange(inputs), {
                config: credentials,
                myTagsUrl: deps.pageUrl,
                existing: state,
                loadDocument: deps.load,
                post: deps.post,
                addTag: deps.addTag,
                signal: deps.signal,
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
                deps.onReload(`row:${tag.id}`);
              }
            },
          });
        } finally {
          deps.mutatingTags.delete(tag.id);
        }
      };
      deps.registerSave(row, saveRow);
    }

    return row;
  };
}
