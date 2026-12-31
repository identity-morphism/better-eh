/**
 * Settings file IO and keymap assignment policy, with no DOM in it.
 *
 * Export/import and the capture-time key binding share one assignment rule (a key belongs to at
 * most one action, capped per action), so the panel only renders and captures; this module decides
 * what a valid keymap and a valid settings file are.
 */

import {
  copyKeymap,
  DEFAULT_KEYMAP,
  isModifierKey,
  KEY_ACTIONS,
  MAX_KEYS_PER_ACTION,
  normalizeKey,
  scopesOverlap,
} from "../keymap-schema";
import type { KeyAction, KeyMap } from "../keymap-schema";
import { DEFAULT_SETTINGS } from "../settings";
import { SCALAR_KEYS, validateScalar } from "../settings-schema";
import type { UserSettings } from "../types";

type SettingsImportResult = { ok: true; settings: UserSettings } | { ok: false; error: string };

export function cloneSettings(settings: Readonly<UserSettings>): UserSettings {
  return { ...settings, keymap: copyKeymap(settings.keymap) };
}

function assign<K extends keyof UserSettings>(
  target: UserSettings,
  key: K,
  value: UserSettings[K],
): void {
  target[key] = value;
}

/** Serialize values in the shape {@link parseSettingsJson} accepts. */
export function serializeSettings(settings: Readonly<UserSettings>): string {
  return JSON.stringify({ app: "better-eh", values: settings }, null, 2);
}

type KeymapAssignment =
  | { ok: true; keymap: KeyMap; movedFrom: KeyAction | null; duplicate: boolean }
  | { ok: false; reason: "limit" | "conflict"; other: KeyAction | null };

/**
 * Bind one key under the policy the capture and import paths share: a key belongs to at most one
 * action, and an action holds at most {@link MAX_KEYS_PER_ACTION} keys.
 *
 * Capture uses `"move"`, so a key bound elsewhere moves to the action being edited. Import uses
 * `"reject"`, so a conflicting file is reported instead of silently reshaping the keymap.
 */
export function assignKey(
  keymap: KeyMap,
  action: KeyAction,
  key: string,
  mode: "move" | "reject",
): KeymapAssignment {
  if (keymap[action].includes(key)) {
    return { ok: true, keymap, movedFrom: null, duplicate: true };
  }
  // Only an action that can fire in the same view conflicts: the reader's fit key and the
  // gallery's open-reader key may both be `F`.
  const scope = KEY_ACTIONS.find((candidate) => candidate.action === action)?.scope ?? "any";
  const other = KEY_ACTIONS.find(
    (candidate) =>
      candidate.action !== action &&
      scopesOverlap(scope, candidate.scope) &&
      keymap[candidate.action].includes(key),
  )?.action;
  if (mode === "reject" && other !== undefined) {
    return { ok: false, reason: "conflict", other };
  }
  if (keymap[action].length >= MAX_KEYS_PER_ACTION) {
    return { ok: false, reason: "limit", other: other ?? null };
  }
  const next = copyKeymap(keymap);
  if (other !== undefined) {
    next[other] = next[other].filter((value) => value !== key);
  }
  next[action] = [...next[action], key];
  return { ok: true, keymap: next, movedFrom: other ?? null, duplicate: false };
}

function parseKeymap(value: Record<string, unknown>): KeyMap | string {
  const seen = new Set<KeyAction>();
  let imported = copyKeymap(DEFAULT_KEYMAP);
  for (const { action } of KEY_ACTIONS) {
    imported[action] = [];
  }

  for (const { action } of KEY_ACTIONS) {
    const raw = value[action];
    if (raw === undefined) {
      continue;
    }
    if (!Array.isArray(raw)) {
      return `The "${action}" bindings must be a list of keys.`;
    }
    seen.add(action);
    for (const entry of raw as unknown[]) {
      if (typeof entry !== "string") {
        return `The "${action}" bindings must be a list of keys.`;
      }
      // The runtime compares `KeyboardEvent.key` with Ctrl, Meta and Alt rejected; Shift is
      // already part of that effective key. A combination would never match, so reject it.
      if (isModifierKey(entry) || (entry.trim().length > 1 && entry.includes("+"))) {
        return `The "${action}" bindings contain a modifier combination; bind the effective key instead.`;
      }
      const key = normalizeKey(entry);
      if (key === null) {
        return `The "${action}" bindings contain an invalid key.`;
      }
      const result = assignKey(imported, action, key, "reject");
      if (!result.ok) {
        return result.reason === "limit"
          ? `The "${action}" bindings allow at most ${MAX_KEYS_PER_ACTION} keys.`
          : `The key "${key}" is bound to more than one action.`;
      }
      imported = result.keymap;
    }
  }

  // An explicit assignment wins over the defaults (and cannot duplicate another explicit one).
  const keymap = copyKeymap(DEFAULT_KEYMAP);
  const explicitKeys = new Set<string>();
  for (const action of seen) {
    for (const key of imported[action]) {
      explicitKeys.add(key);
    }
  }
  for (const { action } of KEY_ACTIONS) {
    keymap[action] = seen.has(action)
      ? imported[action]
      : keymap[action].filter((key) => !explicitKeys.has(key));
  }
  return keymap;
}

/**
 * Validate an already-parsed settings object.
 *
 * Missing values fall back to the built-in defaults, so files written by older versions still
 * import. Invalid types are reported instead of being silently dropped. The backup parser shares
 * its one `JSON.parse` with this, so a backup file is parsed exactly once.
 */
export function settingsFromRecord(raw: unknown): SettingsImportResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "That file does not contain a settings object." };
  }
  const record = raw as Record<string, unknown>;
  let values = record;
  if ("values" in record) {
    const nested = record.values;
    if (typeof nested !== "object" || nested === null || Array.isArray(nested)) {
      return { ok: false, error: `"values" must be a settings object.` };
    }
    values = nested as Record<string, unknown>;
  }
  const settings = cloneSettings(DEFAULT_SETTINGS);

  for (const key of SCALAR_KEYS) {
    const value = values[key];
    if (value === undefined) {
      continue;
    }
    const result = validateScalar(key, value);
    if (!result.ok) {
      return { ok: false, error: result.error };
    }
    assign(settings, key, result.value);
  }

  const keymapValue = values.keymap;
  if (keymapValue !== undefined) {
    if (typeof keymapValue !== "object" || keymapValue === null || Array.isArray(keymapValue)) {
      return { ok: false, error: `"keymap" must be an object.` };
    }
    const keymap = parseKeymap(keymapValue as Record<string, unknown>);
    if (typeof keymap === "string") {
      return { ok: false, error: keymap };
    }
    settings.keymap = keymap;
  }

  return { ok: true, settings };
}

/** Parse an exported settings file; see {@link settingsFromRecord} for the validation policy. */
export function parseSettingsJson(text: string): SettingsImportResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  return settingsFromRecord(raw);
}
