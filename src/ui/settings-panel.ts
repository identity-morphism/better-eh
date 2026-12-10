import { diagnosticReport } from "../diagnostics";
import {
  copyKeymap,
  DEFAULT_KEYMAP,
  KEY_ACTIONS,
  MAX_KEYS_PER_ACTION,
  MODIFIER_KEYS,
  normalizeKey,
} from "../keymap-schema";
import type { KeyAction } from "../keymap-schema";
import { PROJECT_ISSUES_URL, PROJECT_URL } from "../project";
import { getSettings } from "../settings";
import {
  applyScalar,
  BOOLEAN_FIELDS,
  clampNumber,
  NUMBER_FIELDS,
  SELECT_FIELDS,
} from "../settings-schema";
import type { UserSettings } from "../types";
import { applyBackupSections, parseBackup, serializeCurrentBackup } from "./backup";
import { buttonEl, copyText, downloadTextFile as downloadFile, el } from "./dom";
import { createCheckbox, createSelect } from "./form-controls";
import { announceInto } from "./live-region";
import type { DraftBinding } from "./settings-draft";
import { bindValue, labeledField, labeledRow } from "./settings-field";
import { assignKey, cloneSettings } from "./settings-io";

const KEY_LABELS: Record<string, string> = {
  " ": "Space",
  ARROWLEFT: "←",
  ARROWRIGHT: "→",
  ARROWUP: "↑",
  ARROWDOWN: "↓",
  PAGEUP: "Page Up",
  PAGEDOWN: "Page Down",
  BACKSPACE: "Backspace",
  DELETE: "Delete",
  ESCAPE: "Esc",
  ENTER: "Enter",
  HOME: "Home",
  END: "End",
  TAB: "Tab",
};

const VISUALLY_HIDDEN = "settings-file-input";

export const USERSCRIPT_SETTINGS_SECTION_ID = "settings-userscript";

interface SettingsPanelDeps {
  /** Called after a keymap edit, an import or a draft reset/rebase, so the view can refresh. */
  onChange?: (() => void) | undefined;
  /** Replace file writing in tests. */
  exportFile?: (filename: string, contents: string) => void;
  /** Replace the clipboard write in tests; `false` exercises the download fallback. */
  writeClipboard?: (text: string) => Promise<boolean>;
}

/**
 * One panel control's binding, keyed by the settings field it edits: the key discriminant carries
 * the field's value type, so reading and loading settings needs no cast at the use site (the draft
 * engine itself stays untyped internally; runtime validation remains in `applyScalar`).
 */
type PanelBinding<K extends keyof UserSettings> = { readonly key: K } & DraftBinding<
  UserSettings[K]
>;
type AnyPanelBinding = { [K in keyof UserSettings]: PanelBinding<K> }[keyof UserSettings];

/**
 * The panel, bound-only: it renders controls and reads or loads their values, while the settings
 * view owns the one shared draft (dirty state, reset, rebase) and the store write.
 */
interface UserscriptSettingsPanel {
  element: HTMLElement;
  /** The panel's controls, composed by the view into the one shared settings draft. */
  bindings: readonly AnyPanelBinding[];
  /** The settings the controls currently describe, over the stored settings. */
  readDraft(): UserSettings;
  /** Write settings values into the controls; they become the number fields' sync point. */
  loadDraft(settings: UserSettings): void;
}

export function keyLabel(key: string): string {
  return KEY_LABELS[key] ?? key;
}

function setStatus(node: HTMLElement, message: string, error = false): void {
  // Failures assert (role="alert"); routine confirmations stay polite. The swap happens with
  // the write, in the same task, so the assertive region is live when its text lands.
  node.setAttribute("role", error ? "alert" : "status");
  node.setAttribute("aria-live", error ? "assertive" : "polite");
  announceInto(node, message, (value) => {
    node.textContent = value;
    node.classList.toggle("is-error", error && value !== "");
  });
}

/**
 * Render the userscript's own settings.
 *
 * The panel returns its controls as draft bindings plus read/load of the whole settings value. The
 * settings view composes the bindings with the site form's into its one draft, so Apply and Reset
 * see both halves, and performs the store write itself. Export reads the draft and import loads it;
 * neither persists anything.
 */
export function renderUserscriptSettings(deps: SettingsPanelDeps = {}): UserscriptSettingsPanel {
  const bindings: AnyPanelBinding[] = [];
  let synced = cloneSettings(getSettings());
  let keymapDraft = copyKeymap(synced.keymap);
  let capturing: KeyAction | null = null;
  let keymapHost: HTMLElement = el("div");

  const statusNode = el("p", {
    class: "status-line settings-backup-status",
    role: "status",
    "aria-live": "polite",
  });

  // Keymap notices live above the rows, so a rebuild does not discard the message.
  const keymapStatusNode = el("p", {
    class: "status-line settings-keymap-status",
    role: "status",
    "aria-live": "polite",
  });

  const keymapBinding: PanelBinding<"keymap"> = {
    key: "keymap",
    read: () => copyKeymap(keymapDraft),
    write: (value) => {
      keymapDraft = copyKeymap(value);
      capturing = null;
      renderKeymap();
    },
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  };
  bindings.push(keymapBinding);

  const change = (): void => {
    deps.onChange?.();
  };

  function readDraft(): UserSettings {
    const draft = cloneSettings(getSettings());
    for (const binding of bindings) {
      if (binding.key === "keymap") {
        draft.keymap = copyKeymap(binding.read());
      } else {
        applyScalar(draft, binding.key, binding.read());
      }
    }
    return draft;
  }

  function stopCapture(): void {
    capturing = null;
    renderKeymap();
  }

  function addKey(action: KeyAction, key: string): void {
    const result = assignKey(keymapDraft, action, key, "move");
    if (!result.ok) {
      const other = result.other === null ? "another action" : actionLabel(result.other);
      setStatus(
        keymapStatusNode,
        result.reason === "limit"
          ? `Up to ${MAX_KEYS_PER_ACTION} keys per action; remove one first.`
          : `The key ${keyLabel(key)} is bound to ${other}.`,
        true,
      );
      return;
    }
    if (result.duplicate) {
      setStatus(keymapStatusNode, `${keyLabel(key)} is already bound to ${actionLabel(action)}.`);
      return;
    }
    keymapDraft = result.keymap;
    setStatus(
      keymapStatusNode,
      result.movedFrom === null
        ? `Bound ${keyLabel(key)} to ${actionLabel(action)}.`
        : `Moved ${keyLabel(key)} from ${actionLabel(result.movedFrom)} to ${actionLabel(action)}.`,
    );
    renderKeymap();
    change();
  }

  function removeKey(action: KeyAction, key: string): void {
    keymapDraft[action] = keymapDraft[action].filter((value) => value !== key);
    setStatus(keymapStatusNode, `Removed ${keyLabel(key)} from ${actionLabel(action)}.`);
    renderKeymap();
    change();
  }

  function actionLabel(action: KeyAction): string {
    return KEY_ACTIONS.find((field) => field.action === action)?.label ?? action;
  }

  function captureButton(action: KeyAction, label: string): HTMLButtonElement {
    const button = buttonEl({
      class: "settings-key-capture",
      text: "Add key",
      "aria-label": `Add key for ${label}`,
    });
    button.addEventListener("click", () => {
      if (capturing === action) {
        stopCapture();
        return;
      }
      capturing = action;
      renderKeymap();
      const current = keymapHost.querySelector<HTMLButtonElement>(`[data-capture="${action}"]`);
      current?.focus();
    });
    button.addEventListener("keydown", (event) => {
      if (capturing !== action) {
        return;
      }
      const key = event.key;
      if (typeof key !== "string" || key === "") {
        return;
      }
      if (key === "Escape") {
        event.preventDefault();
        stopCapture();
        return;
      }
      // Tab and the modifiers belong to the browser, not to navigation.
      if (key === "Tab" || MODIFIER_KEYS.has(key)) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        event.preventDefault();
        setStatus(
          keymapStatusNode,
          "Ctrl, Meta and Alt belong to the browser; bind the key without them.",
          true,
        );
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const normalized = normalizeKey(key);
      if (normalized !== null) {
        addKey(action, normalized);
      }
      stopCapture();
    });
    button.dataset.capture = action;
    return button;
  }

  function renderKeymap(): void {
    const rows = KEY_ACTIONS.map(({ action, label }) => {
      const keys = keymapDraft[action].map((key) =>
        el(
          "span",
          { class: "settings-key" },
          el("span", { class: "settings-key-name", text: keyLabel(key) }),
          buttonEl({
            class: "settings-key-remove",
            text: "×",
            "aria-label": `× Remove ${keyLabel(key)} from ${label}`,
            onclick: () => removeKey(action, key),
          }),
        ),
      );
      const button = captureButton(action, label);
      if (capturing === action) {
        button.textContent = "Press a key…";
        button.setAttribute("aria-label", `Press a key for ${label}`);
        button.classList.add("capturing");
      }
      return el(
        "div",
        { class: "settings-key-row" },
        el("span", { class: "settings-key-label", text: label }),
        el(
          "span",
          { class: "settings-keys", role: "group", "aria-label": `${label} keys` },
          ...keys,
        ),
        button,
      );
    });
    keymapHost.replaceChildren(...rows);
  }

  function renderBooleanFields(): HTMLElement {
    const items = BOOLEAN_FIELDS.map(({ key, label, hint }) => {
      const id = `settings-userscript-${key}`;
      const control = createCheckbox({ id, checked: synced[key] });
      bindValue(bindings, key, control.readChecked, control.writeChecked);
      return labeledRow(label, control.element, hint);
    });
    return el("div", { class: "settings-rows settings-rows-roomy" }, ...items);
  }

  function renderSelectFields(): HTMLElement {
    const items = SELECT_FIELDS.map((field) => {
      const id = `settings-userscript-${field.key}`;
      const control = createSelect({
        class: "field-select settings-select",
        id,
        value: synced[field.key],
        options: field.options,
      });
      bindValue(bindings, field.key, control.read, control.write);
      return labeledField(field.label, control.element, field.hint);
    });
    return el("div", { class: "settings-select-grid" }, ...items);
  }

  function renderNumberFields(): HTMLElement {
    const items = NUMBER_FIELDS.map((field) => {
      const id = `settings-userscript-${field.key}`;
      const input = el("input", {
        class: "field-input settings-number-input",
        type: "number",
        id,
        min: field.min,
        max: field.max,
        step: 1,
        inputmode: "numeric",
      });
      bindValue(
        bindings,
        field.key,
        () => {
          // An emptied field keeps the value it had when the form was last in sync, so the dirty
          // marker does not flicker while the user replaces the number. `Number("")` is 0, so this
          // has to test the text first or a cleared field would clamp to the minimum.
          const raw = input.value.trim();
          if (raw === "") {
            return synced[field.key];
          }
          const parsed = Number(raw);
          return Number.isFinite(parsed) ? clampNumber(field.key, parsed) : synced[field.key];
        },
        (value) => {
          input.value = String(value);
        },
      );
      return labeledField(field.label, input, field.hint);
    });
    return el("div", { class: "settings-number-grid" }, ...items);
  }

  /** Write one settings field through its binding; the key carries the value type. */
  function writeBinding<K extends keyof UserSettings>(
    binding: PanelBinding<K>,
    value: UserSettings[K],
  ): void {
    binding.write(value);
  }

  function loadDraft(settings: UserSettings): void {
    // The loaded values become the sync point number fields fall back to when emptied, so an
    // import cannot resurrect pre-import values from a stale snapshot.
    synced = cloneSettings(settings);
    for (const binding of bindings) {
      writeBinding(binding, settings[binding.key]);
    }
  }

  function exportSettings(): void {
    const contents = serializeCurrentBackup(readDraft());
    const write = deps.exportFile ?? downloadFile;
    write("better-eh-backup.json", contents);
    setStatus(
      statusNode,
      "Exported better-eh-backup.json (settings, library, quick tags, search history, tag learning).",
    );
  }

  function importSettings(text: string): void {
    const result = parseBackup(text);
    if (!result.ok) {
      setStatus(statusNode, result.error, true);
      return;
    }
    loadDraft(result.backup.settings);
    const merged = applyBackupSections(result.backup);
    setStatus(
      statusNode,
      merged === ""
        ? "Imported settings; review the values and press Apply."
        : `Imported settings into the draft (press Apply); ${merged}.`,
    );
    change();
  }

  async function copyDiagnostics(): Promise<void> {
    const report = diagnosticReport();
    const copied = await (deps.writeClipboard ?? copyText)(report);
    if (copied) {
      setStatus(statusNode, "Diagnostics copied to the clipboard.");
      return;
    }
    if (deps.exportFile) {
      deps.exportFile("better-eh-diagnostics.txt", report);
    } else {
      downloadFile("better-eh-diagnostics.txt", report, "text/plain");
    }
    setStatus(statusNode, "Clipboard unavailable; downloaded the diagnostics instead.");
  }

  const exportButton = buttonEl({ class: "btn btn-ghost settings-export", text: "Export JSON" });
  exportButton.addEventListener("click", exportSettings);

  const diagnosticsButton = buttonEl({
    class: "btn btn-ghost settings-diagnostics",
    text: "Copy diagnostics",
  });
  diagnosticsButton.addEventListener("click", () => {
    void copyDiagnostics();
  });

  const importButton = buttonEl({ class: "btn btn-ghost settings-import", text: "Import JSON" });
  const fileInput = el("input", {
    class: VISUALLY_HIDDEN,
    type: "file",
    accept: "application/json,.json",
    tabindex: -1,
    "aria-hidden": "true",
  });
  importButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (!file) {
      return;
    }
    void file.text().then(
      (text) => {
        importSettings(text);
        fileInput.value = "";
      },
      () => setStatus(statusNode, "Could not read that file.", true),
    );
  });

  const keymapReset = buttonEl({
    class: "btn btn-ghost settings-keymap-reset",
    text: "Reset keys",
  });
  keymapReset.addEventListener("click", () => {
    keymapDraft = copyKeymap(DEFAULT_KEYMAP);
    setStatus(keymapStatusNode, "Keys reset to defaults; press Apply to save.");
    renderKeymap();
    change();
  });

  keymapHost = el("div", { class: "settings-keymap" });
  renderKeymap();

  const feedbackGroup = el(
    "div",
    { class: "settings-panel-group" },
    el("h3", { class: "settings-subhead", text: "Feedback" }),
    el(
      "p",
      { class: "settings-hint" },
      el("a", {
        class: "settings-link",
        href: PROJECT_ISSUES_URL,
        target: "_blank",
        rel: "noopener",
        text: "Report a broken page",
      }),
      " with the route and the Copy diagnostics output. The script sends no telemetry; ",
      el("a", {
        class: "settings-link",
        href: PROJECT_URL,
        target: "_blank",
        rel: "noopener",
        text: "source and releases",
      }),
      " are on GitHub.",
    ),
  );

  const keymapSection = el(
    "div",
    { class: "settings-panel-group" },
    el("h3", { class: "settings-subhead", text: "Keyboard shortcuts" }),
    keymapStatusNode,
    keymapHost,
    keymapReset,
  );

  const section = el(
    "section",
    {
      class: "settings-section settings-panel",
      id: USERSCRIPT_SETTINGS_SECTION_ID,
      "aria-labelledby": `${USERSCRIPT_SETTINGS_SECTION_ID}-title`,
    },
    el("h2", {
      class: "settings-title",
      id: `${USERSCRIPT_SETTINGS_SECTION_ID}-title`,
      text: "Better EH",
    }),
    el("p", {
      class: "settings-hint",
      text: "Userscript preferences stored in this browser. Changes apply after you press Apply.",
    }),
    el(
      "div",
      { class: "settings-panel-group" },
      el("h3", { class: "settings-subhead", text: "Reading and interface" }),
      renderBooleanFields(),
    ),
    el(
      "div",
      { class: "settings-panel-group" },
      el("h3", { class: "settings-subhead", text: "Reader layout" }),
      renderSelectFields(),
    ),
    el(
      "div",
      { class: "settings-panel-group" },
      el("h3", { class: "settings-subhead", text: "Sizing and network" }),
      renderNumberFields(),
    ),
    keymapSection,
    el(
      "div",
      { class: "settings-panel-group" },
      el("h3", { class: "settings-subhead", text: "Backup" }),
      el(
        "div",
        { class: "settings-panel-actions" },
        exportButton,
        importButton,
        diagnosticsButton,
        fileInput,
      ),
      statusNode,
    ),
    feedbackGroup,
  );

  loadDraft(synced);

  return {
    element: section,
    bindings,
    readDraft,
    loadDraft,
  };
}
