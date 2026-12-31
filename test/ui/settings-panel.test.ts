import { beforeEach, describe, expect, test } from "bun:test";

import {
  DEFAULT_SETTINGS,
  getSettings,
  onSettingsChange,
  updateSettings,
} from "../../src/settings";
import { NUMBER_FIELDS, SCALAR_KEYS } from "../../src/settings-schema";
import { createSettingsDraft } from "../../src/ui/settings-draft";
import { parseSettingsJson, serializeSettings } from "../../src/ui/settings-io";
import { renderUserscriptSettings } from "../../src/ui/settings-panel";
import { dispatchKey, flushMicrotasks } from "./async";
import { installDom, mountHost } from "./dom";

let root: HTMLElement;

beforeEach(() => {
  installDom();
  updateSettings(DEFAULT_SETTINGS);
  root = mountHost();
});

function render(deps?: Parameters<typeof renderUserscriptSettings>[0]) {
  const panel = renderUserscriptSettings(deps);
  root.append(panel.element);
  // The panel is bound-only; the harness wraps its bindings in the one draft engine, once, and
  // applies through it exactly as the settings view does.
  const draft = createSettingsDraft({ bindings: panel.bindings, onChange: deps?.onChange });
  const apply = (): void => {
    const settings = panel.readDraft();
    updateSettings(settings);
    panel.loadDraft(settings);
    draft.rebase();
  };
  return { ...panel, apply, isDirty: () => draft.isDirty(), reset: () => draft.reset() };
}

function control<T extends HTMLElement>(id: string): T {
  const found = root.querySelector<T>(`#${id}`);
  if (!found) {
    throw new Error(`missing control: ${id}`);
  }
  return found;
}

function capture(action: string): HTMLButtonElement {
  const found = root.querySelector<HTMLButtonElement>(`[data-capture="${action}"]`);
  if (!found) {
    throw new Error(`missing capture button: ${action}`);
  }
  return found;
}

function choose(id: string, value: string): void {
  const select = control<HTMLSelectElement>(id);
  const option = [...select.options].find((candidate) => candidate.value === value);
  if (!option) {
    throw new Error(`missing option: ${id}=${value}`);
  }
  option.selected = true;
  option.setAttribute("selected", "");
}

function importFile(json: string): void {
  const input = root.querySelector<HTMLInputElement>(".settings-file-input");
  if (!input) {
    throw new Error("missing file input");
  }
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [{ text: () => Promise.resolve(json) }],
  });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function status(): string {
  return root.querySelector(".settings-backup-status")?.textContent ?? "";
}

describe("renderUserscriptSettings", () => {
  test("renders a control for every setting from the saved values", () => {
    updateSettings({
      ...DEFAULT_SETTINGS,
      scrollStep: 300,
      fitHeight: false,
      keymap: { ...DEFAULT_SETTINGS.keymap, next: ["N"] },
    });
    render();

    expect(control<HTMLInputElement>("settings-userscript-scrollStep").value).toBe("300");
    expect(control<HTMLInputElement>("settings-userscript-fitHeight").checked).toBe(false);
    expect(
      control<HTMLSelectElement>("settings-userscript-readerMode")
        .querySelector("option[selected]")
        ?.getAttribute("value"),
    ).toBe("single");
    expect(capture("next").closest(".settings-key-row")?.textContent).toContain("N");
  });

  test("renders exactly one control per schema scalar", () => {
    render();

    for (const key of SCALAR_KEYS) {
      expect(root.querySelectorAll(`#settings-userscript-${key}`)).toHaveLength(1);
    }
  });

  test("exposes one draft binding per control", () => {
    const panel = render();

    const keys: string[] = panel.bindings.map((binding) => binding.key).sort();
    expect(keys).toEqual([...SCALAR_KEYS, "keymap"].sort());
  });

  test("number controls take their bounds from the schema", () => {
    render();

    for (const field of NUMBER_FIELDS) {
      const input = control<HTMLInputElement>(`settings-userscript-${field.key}`);
      expect(input.getAttribute("min")).toBe(String(field.min));
      expect(input.getAttribute("max")).toBe(String(field.max));
    }
  });

  test("an emptied number field keeps its baseline instead of clamping to the minimum", () => {
    const panel = render();

    control<HTMLInputElement>("settings-userscript-netConcurrency").value = "";
    panel.apply();

    expect(getSettings().netConcurrency).toBe(DEFAULT_SETTINGS.netConcurrency);
  });

  test("apply clamps an out-of-range number through the store", () => {
    const panel = render();

    control<HTMLInputElement>("settings-userscript-netConcurrency").value = "999";
    panel.apply();

    expect(getSettings().netConcurrency).toBe(8);
    expect(control<HTMLInputElement>("settings-userscript-netConcurrency").value).toBe("8");
  });

  test("apply persists the draft and notifies once", () => {
    const panel = render();
    const seen: number[] = [];
    const off = onSettingsChange((settings) => seen.push(settings.scrollStep));

    control<HTMLInputElement>("settings-userscript-fitHeight").checked = false;
    control<HTMLInputElement>("settings-userscript-scrollStep").value = "640";
    choose("settings-userscript-readerMode", "spread");
    choose("settings-userscript-readingDirection", "rtl");
    expect(panel.isDirty()).toBe(true);

    panel.apply();

    expect(getSettings().fitHeight).toBe(false);
    expect(getSettings().scrollStep).toBe(640);
    expect(getSettings().readerMode).toBe("spread");
    expect(getSettings().readingDirection).toBe("rtl");
    expect(seen).toEqual([640]);
    // The controls are normalized to the persisted values, so the form is clean again.
    expect(control<HTMLInputElement>("settings-userscript-scrollStep").value).toBe("640");
    off();
  });

  test("reset restores the rendered baseline without touching the store", () => {
    const panel = render();
    expect(panel.isDirty()).toBe(false);
    control<HTMLInputElement>("settings-userscript-debug").checked = true;
    control<HTMLInputElement>("settings-userscript-gap").value = "40";
    dispatchKey(capture("next"), "keydown", "N");

    panel.reset();

    expect(panel.isDirty()).toBe(false);
    expect(getSettings().debug).toBe(false);
    expect(getSettings().gap).toBe(DEFAULT_SETTINGS.gap);
    expect(getSettings().keymap.next).toEqual(DEFAULT_SETTINGS.keymap.next);
    expect(control<HTMLInputElement>("settings-userscript-debug").checked).toBe(false);
  });

  test("captures a key and moves a conflicting binding off its old action", () => {
    const panel = render();

    capture("next").click();
    expect(capture("next").textContent).toBe("Press a key…");
    dispatchKey(capture("next"), "keydown", "Z");

    panel.apply();
    expect(getSettings().keymap.next).toContain("Z");

    // D starts on "next"; binding it to "prev" must move it rather than duplicate it.
    capture("prev").click();
    dispatchKey(capture("prev"), "keydown", "D");

    panel.apply();
    expect(getSettings().keymap.prev).toContain("D");
    expect(getSettings().keymap.next).not.toContain("D");
    expect(root.querySelector(".settings-keymap-status")?.textContent).toContain("Moved D");
  });

  test("capture stops at the shared per-action limit", () => {
    const panel = render();
    for (const key of ["Z", "X", "C", "V", "B", "N"]) {
      capture("next").click();
      dispatchKey(capture("next"), "keydown", key);
    }

    capture("next").click();
    dispatchKey(capture("next"), "keydown", "M");

    expect(root.querySelector(".settings-keymap-status")?.textContent).toContain("Up to 8");
    panel.apply();
    expect(getSettings().keymap.next).not.toContain("M");
  });

  test("capture rejects modified keys, Tab and Escape", () => {
    const panel = render();
    capture("next").click();

    const modified = new Event("keydown", { bubbles: true, cancelable: true });
    Object.defineProperty(modified, "key", { value: "k" });
    Object.defineProperty(modified, "ctrlKey", { value: true });
    capture("next").dispatchEvent(modified);
    expect(root.querySelector(".settings-keymap-status")?.textContent).toContain("Ctrl");

    dispatchKey(capture("next"), "keydown", "Tab");
    expect(capture("next").textContent).toBe("Press a key…");

    dispatchKey(capture("next"), "keydown", "Escape");
    expect(capture("next").textContent).toBe("Add key");
    panel.apply();
    expect(getSettings().keymap.next).not.toContain("K");
    expect(getSettings().keymap.next).toEqual(DEFAULT_SETTINGS.keymap.next);
  });

  test("reset keys edits the draft until apply", () => {
    const panel = render();
    dispatchKey(capture("next"), "keydown", "N");
    root.querySelector<HTMLButtonElement>(".settings-keymap-reset")?.click();

    panel.apply();
    expect(getSettings().keymap).toEqual(DEFAULT_SETTINGS.keymap);
  });

  test("export writes the current draft, including unsaved edits", () => {
    let name = "";
    let contents = "";
    render({
      exportFile: (filename, text) => {
        name = filename;
        contents = text;
      },
    });

    control<HTMLInputElement>("settings-userscript-scrollStep").value = "777";
    root.querySelector<HTMLButtonElement>(".settings-export")?.click();

    expect(name).toBe("better-eh-backup.json");
    const parsed = JSON.parse(contents) as { values: { scrollStep: number } };
    expect(parsed.values.scrollStep).toBe(777);
    expect(status()).toContain("Exported");
  });

  test("copies a diagnostics report", async () => {
    let copied = "";
    render({
      writeClipboard: (text) => {
        copied = text;
        return Promise.resolve(true);
      },
    });
    root.querySelector<HTMLButtonElement>(".settings-diagnostics")?.click();
    await flushMicrotasks(4);

    expect(copied).toContain("Better EH");
    expect(copied).toContain("Recent events");
    expect(status()).toContain("Diagnostics copied");
  });

  test("downloads diagnostics when the clipboard is unavailable", async () => {
    let downloaded = "";
    render({
      writeClipboard: () => Promise.resolve(false),
      exportFile: (_filename, contents) => {
        downloaded = contents;
      },
    });
    root.querySelector<HTMLButtonElement>(".settings-diagnostics")?.click();
    await flushMicrotasks(4);

    expect(downloaded).toContain("Recent events");
    expect(status()).toContain("downloaded");
  });

  test("import fills the controls and waits for apply", async () => {
    const panel = render();
    importFile(
      JSON.stringify({
        values: { scrollStep: 333, fitHeight: false, keymap: { next: ["N", "N"] } },
      }),
    );
    await flushMicrotasks(8);

    expect(control<HTMLInputElement>("settings-userscript-scrollStep").value).toBe("333");
    expect(control<HTMLInputElement>("settings-userscript-fitHeight").checked).toBe(false);
    expect(getSettings().scrollStep).toBe(DEFAULT_SETTINGS.scrollStep);
    expect(status()).toContain("review");

    panel.apply();
    expect(getSettings().scrollStep).toBe(333);
    expect(getSettings().keymap.next).toEqual(["N"]);
    // Actions missing from the file keep their defaults.
    expect(getSettings().keymap.prev).toEqual(DEFAULT_SETTINGS.keymap.prev);
  });

  test("clearing a number field after import keeps the imported value on apply", async () => {
    const panel = render();
    importFile(JSON.stringify({ values: { scrollStep: 333 } }));
    await flushMicrotasks(8);

    control<HTMLInputElement>("settings-userscript-scrollStep").value = "";
    panel.apply();

    expect(getSettings().scrollStep).toBe(333);
  });

  test("invalid imports are reported without changing the controls", async () => {
    render();
    importFile("{not json");
    await flushMicrotasks(8);

    expect(status()).toContain("not valid JSON");
    expect(root.querySelector(".settings-backup-status")?.classList.contains("is-error")).toBe(
      true,
    );
    expect(control<HTMLInputElement>("settings-userscript-scrollStep").value).toBe(
      String(DEFAULT_SETTINGS.scrollStep),
    );
  });
});

describe("keymap conflicts", () => {
  test("one key may serve actions that never share a view", () => {
    // F toggles fit-height in the reader and opens the reader from a gallery, so both keep it.
    const result = parseSettingsJson(serializeSettings(DEFAULT_SETTINGS));

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.settings.keymap.read).toEqual(["F"]);
    expect(result.settings.keymap.fit).toEqual(["F"]);
  });

  test("one key on two actions in the same view is still rejected", () => {
    const collide = {
      ...DEFAULT_SETTINGS,
      keymap: { ...DEFAULT_SETTINGS.keymap, read: ["D"] },
    };

    const result = parseSettingsJson(serializeSettings(collide));

    expect(result.ok).toBe(false);
    if (result.ok) {
      throw new Error("expected the shared key to be rejected");
    }
    expect(result.error).toContain('"D"');
  });
});

describe("parseSettingsJson", () => {
  test("accepts the exported envelope and clamps numbers to their ranges", () => {
    const result = parseSettingsJson(
      serializeSettings({ ...DEFAULT_SETTINGS, gap: 12, netConcurrency: 2 }),
    );
    expect(result.ok).toBe(true);

    const clamped = parseSettingsJson(JSON.stringify({ values: { gap: -4, scrollStep: 1e9 } }));
    if (!clamped.ok) {
      throw new Error(clamped.error);
    }
    expect(clamped.settings.gap).toBe(0);
    expect(clamped.settings.scrollStep).toBe(5000);
  });

  test("rejects wrong types, impossible keys and a non-object envelope", () => {
    expect(parseSettingsJson("[]")).toEqual({
      ok: false,
      error: "That file does not contain a settings object.",
    });
    expect(parseSettingsJson('{"debug":"yes"}')).toEqual({
      ok: false,
      error: '"debug" must be true or false.',
    });
    const badKeymap = parseSettingsJson('{"keymap":{"next":"D"}}');
    expect(badKeymap.ok).toBe(false);
    if (!badKeymap.ok) {
      expect(badKeymap.error).toContain("list of keys");
    }

    for (const text of [
      '{"gap":"12"}',
      '{"readerMode":"strip"}',
      '{"readingDirection":"up"}',
      '{"keymap":{"next":[1]}}',
      '{"keymap":{"next":["Ctrl+K"]}}',
      '{"keymap":{"next":["Shift"]}}',
      '{"values":[]}',
    ]) {
      expect(parseSettingsJson(text).ok).toBe(false);
    }
  });

  test("imports keymaps under the shared move, conflict and limit policy", () => {
    const moved = parseSettingsJson('{"keymap":{"prev":["D"]}}');
    if (!moved.ok) {
      throw new Error(moved.error);
    }
    expect(moved.settings.keymap.prev).toEqual(["D"]);
    expect(moved.settings.keymap.next).not.toContain("D");

    const conflict = parseSettingsJson('{"keymap":{"next":["X"],"prev":["X"]}}');
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.error).toContain("more than one action");
    }

    const overLimit = parseSettingsJson(
      '{"keymap":{"next":["1","2","3","4","5","6","7","8","9"]}}',
    );
    expect(overLimit.ok).toBe(false);
    if (!overLimit.ok) {
      expect(overLimit.error).toContain("at most");
    }
  });
});
