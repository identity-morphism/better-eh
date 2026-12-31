import type { UconfigField, UconfigSection } from "../parse/uconfig";
import { categorySwitchShown, categorySwitchValue, uconfigBody } from "../parse/uconfig";
import { nativePath } from "../routes/identity";
import { updateSettings } from "../settings";
import { SITE_PATHS, siteUrl } from "../site";
import { postForm } from "../transport/http";
import type { Child } from "../ui/dom";
import { buttonEl, el, whenAborted } from "../ui/dom";
import { createCheckbox, createChoice, createSelect } from "../ui/form-controls";
import type { CheckedControl } from "../ui/form-controls";
import { trackSectionRow } from "../ui/jump-row";
import { announceInto } from "../ui/live-region";
import { listHeader } from "../ui/page-scaffold";
import { createPendingAction } from "../ui/pending-action";
import { createSettingsDraft } from "../ui/settings-draft";
import type { DraftBinding } from "../ui/settings-draft";
import { bindValue, labeledField, labeledRow } from "../ui/settings-field";
import { renderUserscriptSettings, USERSCRIPT_SETTINGS_SECTION_ID } from "../ui/settings-panel";
import { showToast } from "../ui/toast";
import { renderTopbar, searchFrom } from "../ui/topbar";
import type { ViewContext } from "./context";

type Save = (body: URLSearchParams, signal?: AbortSignal) => Promise<void>;

/** The site's settings form: a form POST to `/uconfig.php` with the current session's cookie. */
const saveSiteSettings: Save = async (body, signal) => {
  await postForm(siteUrl(SITE_PATHS.uconfig), body, {
    failure: "Saving settings failed",
    signal,
  });
};

/** Injectable side effects; the production defaults post to the site. */
interface SettingsDeps {
  save?: Save;
}

function humanize(name: string): string {
  const words = name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  return words === "" ? name : words.charAt(0).toUpperCase() + words.slice(1);
}

function sectionIds(sections: readonly UconfigSection[]): string[] {
  const used = new Set<string>();
  return sections.map((section, index) => {
    const anchor = section.anchor.replace(/[^\w-]+/g, "-");
    const base = anchor === "" ? `settings-section-${index}` : `settings-${anchor}`;
    let id = base;
    for (let suffix = 2; used.has(id); suffix++) {
      id = `${base}-${suffix}`;
    }
    used.add(id);
    return id;
  });
}

function fieldId(sectionIndex: number, fieldIndex: number): string {
  return `setting-${sectionIndex}-${fieldIndex}`;
}

/** The label and hint the site's field metadata resolves to for one control. */
function fieldText(
  field: { name: string; prompt: string | null; label: string | null },
  sectionTitle: string,
): { label: string; hint: string } {
  const label = field.label ?? (sectionTitle !== "" ? sectionTitle : humanize(field.name));
  return { label, hint: field.prompt !== null && field.prompt !== label ? field.prompt : "" };
}

function radioGroup(
  field: Extract<UconfigField, { kind: "radio" }>,
  id: string,
  bindings: Array<DraftBinding<string>>,
): HTMLElement {
  const choices: CheckedControl[] = [];
  const options = field.options.map((option, index) => {
    const inputId = `${id}-${index}`;
    const choice = createChoice({
      type: "radio",
      id: inputId,
      name: field.name,
      value: option.value,
      checked: option.value === field.value,
      disabled: option.disabled,
    });
    choices.push(choice);
    return el(
      "label",
      { class: "settings-row", for: inputId },
      choice.element,
      el("span", { text: option.label }),
    );
  });

  bindValue(
    bindings,
    field.name,
    () => choices.find((choice) => choice.readChecked())?.element.value ?? "",
    (value) => {
      for (const choice of choices) {
        choice.writeChecked(choice.element.value === value);
      }
    },
  );

  return el(
    "fieldset",
    { class: "settings-group" },
    el("legend", { class: "settings-subhead", text: field.prompt ?? humanize(field.name) }),
    el("div", { class: "settings-rows" }, ...options),
  );
}

function checkboxItem(
  field: Extract<UconfigField, { kind: "checkbox" }>,
  id: string,
  bindings: Array<DraftBinding<string>>,
): HTMLElement {
  const control = createCheckbox({
    id,
    name: field.name,
    value: field.value === "" ? "on" : field.value,
    checked: field.value !== "",
    disabled: field.disabled,
  });
  bindValue(bindings, field.name, control.readValue, control.writeValue);
  return labeledRow(field.label ?? humanize(field.name), control.element);
}

function checkboxGroup(
  group: ReadonlyArray<{ field: Extract<UconfigField, { kind: "checkbox" }>; index: number }>,
  sectionIndex: number,
  bindings: Array<DraftBinding<string>>,
): HTMLElement {
  const items = group.map(({ field, index }) =>
    checkboxItem(field, fieldId(sectionIndex, index), bindings),
  );
  const prompt = group[0]?.field.prompt ?? null;
  if (prompt === null) {
    return el("div", { class: "settings-rows" }, ...items);
  }
  return el(
    "fieldset",
    { class: "settings-group" },
    el("legend", { class: "settings-subhead", text: prompt }),
    el("div", { class: "settings-rows" }, ...items),
  );
}

function selectField(
  field: Extract<UconfigField, { kind: "select" }>,
  id: string,
  bindings: Array<DraftBinding<string>>,
  sectionTitle: string,
): HTMLElement {
  const control = createSelect({
    class: "field-select",
    id,
    name: field.name,
    disabled: field.disabled,
    value: field.value,
    options: field.options.map((option) => ({
      value: option.value,
      label: option.label,
      disabled: option.disabled,
    })),
  });
  bindValue(bindings, field.name, control.read, control.write);
  const { label, hint } = fieldText(field, sectionTitle);
  return labeledField(label, control.element, hint);
}

function textField(
  field: Extract<UconfigField, { kind: "text" }>,
  id: string,
  bindings: Array<DraftBinding<string>>,
  sectionTitle: string,
): HTMLElement {
  const input = el("input", {
    class: "field-input",
    type: "text",
    id,
    name: field.name,
    value: field.value,
    // Numeric settings (max image size, page limits) otherwise open the alphabetic keyboard.
    inputmode: /^\d+$/u.test(field.value.trim()) ? "numeric" : null,
    autocomplete: "off",
    disabled: field.disabled ? "" : null,
  });
  bindValue(
    bindings,
    field.name,
    () => input.value,
    (value) => {
      input.value = value;
    },
  );
  const { label, hint } = fieldText(field, sectionTitle);
  return labeledField(label, input, hint);
}

function textareaField(
  field: Extract<UconfigField, { kind: "textarea" }>,
  id: string,
  bindings: Array<DraftBinding<string>>,
  sectionTitle: string,
): HTMLElement {
  const textarea = el("textarea", {
    class: "field-input settings-textarea",
    id,
    name: field.name,
    rows: 4,
    disabled: field.disabled ? "" : null,
  });
  textarea.value = field.value;
  bindValue(
    bindings,
    field.name,
    () => textarea.value,
    (value) => {
      textarea.value = value;
    },
  );
  const { label, hint } = fieldText(field, sectionTitle);
  return labeledField(label, textarea, hint);
}

function hiddenField(
  field: Extract<UconfigField, { kind: "hidden" }>,
  bindings: Array<DraftBinding<string>>,
): HTMLInputElement {
  const input = el("input", { type: "hidden", name: field.name, value: field.value });
  bindValue(
    bindings,
    field.name,
    () => input.value,
    (value) => {
      input.value = value;
    },
  );
  return input;
}

function renderField(
  field: UconfigField,
  sectionIndex: number,
  fieldIndex: number,
  bindings: Array<DraftBinding<string>>,
  sectionTitle: string,
): HTMLElement {
  const id = fieldId(sectionIndex, fieldIndex);
  switch (field.kind) {
    case "radio":
      return radioGroup(field, id, bindings);
    case "checkbox":
      return checkboxItem(field, id, bindings);
    case "select":
      return selectField(field, id, bindings, sectionTitle);
    case "text":
      return textField(field, id, bindings, sectionTitle);
    case "textarea":
      return textareaField(field, id, bindings, sectionTitle);
    case "hidden":
      return hiddenField(field, bindings);
  }
}

/**
 * Default front-page/search categories.
 *
 * The site keeps each switch in a hidden `ct_*` input (`0` shown, `1` excluded) and toggles it from
 * a coloured chip. Rendering only the hidden inputs would make the setting unchangeable, so each
 * chip owns the hidden input through its draft binding: a click writes the next value through the
 * binding, repaints the chip and lets the event notify the shared draft.
 */
function categoryChips(
  entries: ReadonlyArray<{ field: Extract<UconfigField, { kind: "hidden" }>; index: number }>,
  sectionIndex: number,
  bindings: Array<DraftBinding<string>>,
): HTMLElement {
  const row = el("div", { class: "settings-cat-chips" });
  for (const { field } of entries) {
    const category = field.category;
    if (!category) {
      continue;
    }
    const input = el("input", { type: "hidden", name: field.name, value: field.value });
    const chip = buttonEl({
      class: `cat-chip ${category.cls}`,
      text: category.name,
      title: "Show this category by default",
    });
    const paint = (): void => {
      const shown = categorySwitchShown(input.value);
      chip.setAttribute("aria-pressed", shown ? "true" : "false");
    };
    const binding: DraftBinding<string> = {
      key: field.name,
      read: () => input.value,
      write: (value) => {
        input.value = value;
        paint();
      },
    };
    binding.write(field.value);
    chip.addEventListener("click", () => {
      binding.write(categorySwitchValue(!categorySwitchShown(input.value)));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    row.append(input, chip);
    bindings.push(binding);
  }
  return el(
    "div",
    {
      class: "settings-field",
      id: `setting-${sectionIndex}-categories`,
      role: "group",
      "aria-labelledby": `setting-${sectionIndex}-categories-label`,
    },
    el("span", {
      class: "eyebrow",
      id: `setting-${sectionIndex}-categories-label`,
      text: "Default categories",
    }),
    row,
  );
}

/** Checkboxes that share a prompt form one option group (the language matrix, for example). */
function renderSection(
  section: UconfigSection,
  sectionIndex: number,
  id: string,
  bindings: Array<DraftBinding<string>>,
): HTMLElement {
  const children: Child[] = [];
  const categoryEntries = section.fields.flatMap((field, fieldIndex) =>
    field.kind === "hidden" && field.category !== null ? [{ field, index: fieldIndex }] : [],
  );
  const categoryIndexes = new Set(categoryEntries.map(({ index }) => index));
  if (categoryEntries.length > 0) {
    children.push(categoryChips(categoryEntries, sectionIndex, bindings));
  }
  let index = 0;

  while (index < section.fields.length) {
    const field = section.fields[index];
    if (!field) {
      index++;
      continue;
    }
    if (categoryIndexes.has(index)) {
      index++;
      continue;
    }
    if (field.kind !== "checkbox") {
      children.push(renderField(field, sectionIndex, index, bindings, section.title));
      index++;
      continue;
    }

    const group: Array<{ field: Extract<UconfigField, { kind: "checkbox" }>; index: number }> = [
      { field, index },
    ];
    let next = index + 1;
    while (next < section.fields.length) {
      const candidate = section.fields[next];
      if (candidate?.kind !== "checkbox" || candidate.prompt !== field.prompt) {
        break;
      }
      group.push({ field: candidate, index: next });
      next++;
    }
    children.push(
      group.length === 1 && field.prompt === null
        ? renderField(field, sectionIndex, index, bindings, section.title)
        : checkboxGroup(group, sectionIndex, bindings),
    );
    index = next;
  }

  return el(
    "section",
    { class: "settings-section", id, tabindex: "-1", "aria-labelledby": `${id}-title` },
    el("h2", { class: "settings-title", id: `${id}-title`, text: section.title }),
    ...children,
  );
}

/**
 * Render the site settings form with a section jump nav and a sticky Apply/Reset bar.
 *
 * Apply posts the full form body but marks only the controls the user changed as overrides, so
 * untouched settings round-trip byte-for-byte. While the request is in flight the button is
 * disabled and reads "Saving…"; a failure leaves the user's edits in place and shows the message
 * inline, while success moves the Reset baseline to the saved state.
 */
export function renderSettings(
  host: HTMLElement,
  sections: readonly UconfigSection[],
  ctx: ViewContext,
  deps?: SettingsDeps,
): void {
  const ids = sectionIds(sections);
  const uconfigBindings: Array<DraftBinding<string>> = [];
  const sectionNodes: HTMLElement[] = [];
  const jumpLinks: HTMLElement[] = [];
  let markCurrent: ((index: number) => void) | null = null;

  const panel = renderUserscriptSettings({ onChange: () => syncDirty() });
  panel.element.setAttribute("tabindex", "-1");

  // Scroll explicitly: native hash jumps are unreliable inside the app shell, and a plain `#hash`
  // would also add a history entry per section.
  const jumpLink = (id: string, title: string, index: number): HTMLElement => {
    const link = el("a", { class: "settings-jump-link", href: `#${id}`, text: title });
    link.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        const target = document.getElementById(id);
        target?.scrollIntoView({ block: "start" });
        // Move focus with the scroll: leaving it on the jump link makes the next Tab restart
        // from the nav instead of reading the section the link named.
        target?.focus({ preventScroll: true });
        history.replaceState(history.state, "", `#${id}`);
        markCurrent?.(index);
      },
      { signal: ctx.signal },
    );
    return link;
  };

  // The script's own preferences lead: after the site's many sections they were out of reach.
  sectionNodes.push(panel.element);
  jumpLinks.push(jumpLink(USERSCRIPT_SETTINGS_SECTION_ID, "Better EH", 0));
  sections.forEach((section, index) => {
    const id = ids[index] ?? `settings-section-${index}`;
    sectionNodes.push(renderSection(section, index, id, uconfigBindings));
    jumpLinks.push(jumpLink(id, section.title, index + 1));
  });

  const errorNode = el("p", { class: "settings-error", role: "alert", hidden: "" });
  const apply = buttonEl({ class: "btn btn-primary settings-apply", text: "Apply" });
  const reset = buttonEl({ class: "btn btn-ghost settings-reset", text: "Reset" });
  // Starts empty: the text is written only as the region becomes visible (see `syncDirty`),
  // because a region unhidden with its final text already in place is not announced.
  const dirtyLabel = el("span", { class: "settings-dirty", role: "status", hidden: "" });
  const actions = el(
    "div",
    { class: "settings-actions", role: "group", "aria-label": "Settings actions" },
    errorNode,
    dirtyLabel,
    el("div", { class: "settings-action-buttons" }, reset, apply),
  );

  const jump = el(
    "nav",
    { class: "settings-jump", "aria-label": "Settings sections" },
    ...jumpLinks,
  );

  // As a sidebar the row spans every section beside it, which is what lets it stay pinned.
  jump.style.gridRow = `1 / span ${sectionNodes.length + 1}`;

  host.append(
    renderTopbar({ onSearch: searchFrom(ctx.navigate), chips: "none", signal: ctx.signal }),
    listHeader({
      title: "Settings",
      summary: [
        el("a", {
          class: "settings-native",
          href: nativePath(SITE_PATHS.uconfig),
          "data-native": "",
          text: "Native settings",
          title: "Open the site's own settings page (display-name profiles, category switches)",
        }),
      ],
    }),
    el("div", { class: "settings-page" }, jump, ...sectionNodes, actions),
  );

  markCurrent = trackSectionRow(
    { row: jump, links: jumpLinks, sections: sectionNodes },
    ctx.signal,
  );

  const save: Save = deps?.save ?? saveSiteSettings;
  // One draft over both halves: the panel's bindings and the site's uconfig fields share a
  // baseline, so Reset and the dirty answer cannot disagree.
  const draft = createSettingsDraft({
    bindings: [...uconfigBindings, ...panel.bindings],
    onChange: () => syncDirty(),
  });
  const uconfigKeys = new Set(uconfigBindings.map((binding) => binding.key));
  const pending = createPendingAction();
  let dirty = false;

  const clearError = (): void => {
    errorNode.textContent = "";
    errorNode.setAttribute("hidden", "");
  };

  const showError = (message: string): void => {
    errorNode.textContent = message;
    errorNode.removeAttribute("hidden");
  };

  /** Reflect the shared draft in the sticky bar. */
  function syncDirty(): void {
    const wasDirty = dirty;
    dirty = draft.isDirty();
    apply.disabled = !dirty || pending.busy;
    reset.disabled = !dirty || pending.busy;
    dirtyLabel.hidden = !dirty;
    if (dirty && !wasDirty) {
      announceInto(dirtyLabel, "Unsaved changes", (value) => {
        dirtyLabel.textContent = value;
      });
    } else if (!dirty) {
      dirtyLabel.textContent = "";
    }
  }

  /** Site values this visit already saved; a later batch must not resend their page-load value. */
  const posted = new Map<string, string>();

  const submitOnce = async (): Promise<void> => {
    // The diff decides whether there is anything to post; the button state is only a hint.
    const changed = draft.changed();
    const overrides = new Map<string, string>();
    for (const [key, value] of changed) {
      if (uconfigKeys.has(key)) {
        overrides.set(key, String(value));
      }
    }
    const settingsChanged = panel.bindings.some((binding) => changed.has(binding.key));
    if (overrides.size === 0 && !settingsChanged) {
      syncDirty();
      return;
    }

    // `sections` holds the values parsed when the page mounted, so earlier saves have to be
    // folded back in; otherwise this body would revert them to their page-load state.
    const body = new Map(posted);
    for (const [key, value] of overrides) {
      body.set(key, value);
    }

    clearError();

    if (overrides.size > 0) {
      await save(uconfigBody(sections, body), ctx.signal);
      if (ctx.signal.aborted) {
        return;
      }
      for (const [key, value] of overrides) {
        posted.set(key, value);
      }
      // Only what was posted becomes the baseline; anything typed during the request stays dirty.
      draft.rebase(new Map(overrides));
    }
    if (settingsChanged) {
      // The view owns the store write: persist the panel's draft, normalize its controls to the
      // persisted values, then rebase the shared draft on what was actually saved.
      const settings = panel.readDraft();
      updateSettings(settings);
      panel.loadDraft(settings);
      draft.rebase(new Map(panel.bindings.map((binding) => [binding.key, binding.read()])));
    }
    showToast("Settings saved");
  };

  const submit = async (): Promise<void> => {
    // Disabling Apply while saving drops its focus to <body>; settle puts it back on the
    // button the user actually pressed (a no-op if the save left nothing dirty to apply).
    const pressed =
      document.activeElement === apply ? apply : document.activeElement === reset ? reset : null;
    await pending.run({
      run: submitOnce,
      signal: ctx.signal,
      settle: () => pressed,
      recover: () => pressed,
      setBusy: (busy) => {
        apply.textContent = busy ? "Saving…" : "Apply";
        syncDirty();
      },
      failure: "Saving settings failed.",
      failed: (message) => showError(message),
    });
    syncDirty();
  };

  apply.addEventListener(
    "click",
    () => {
      void submit();
    },
    { signal: ctx.signal },
  );

  reset.addEventListener(
    "click",
    () => {
      clearError();
      draft.reset();
      // Reset disables both bar buttons, which would drop focus to <body>; land on the first
      // control so the next Tab continues from the form, not the top of the page.
      host.querySelector<HTMLElement>("input, select, textarea")?.focus();
    },
    { signal: ctx.signal },
  );

  for (const type of ["input", "change"] as const) {
    host.addEventListener(type, syncDirty, { signal: ctx.signal });
  }

  // Losing a long edit to a stray click on a tab is the expensive failure here.
  ctx.setLeaveGuard(() => !dirty || confirm("Discard unsaved changes to your settings?"));
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (!dirty) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    },
    { signal: ctx.signal },
  );
  whenAborted(ctx.signal, () => ctx.setLeaveGuard(null));

  syncDirty();
}
