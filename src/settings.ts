import type { Unsubscribe } from "./emitter";
import { createEmitter } from "./emitter";
import { isRecord } from "./guards";
import {
  defaultKeymap,
  freezeKeymap,
  KEY_ACTIONS,
  normalizeKey,
  sanitizeKeymapPatch,
} from "./keymap-schema";
import type { KeyAction } from "./keymap-schema";
import { setDebugGate } from "./log";
import {
  applyScalar,
  defaultScalars,
  SCALAR_KEYS,
  type StoredSettingsPatch,
} from "./settings-schema";
import { STORAGE_KEYS } from "./storage-keys";
import { createStore } from "./store";
import type { UserSettings } from "./types";

const VERSION = 2;

const settingsChanged = createEmitter<Readonly<UserSettings>>();

export const DEFAULT_SETTINGS: UserSettings = Object.freeze({
  ...defaultScalars(),
  keymap: defaultKeymap(),
});

/** The stored patch, salvaged field by field downstream; anything else is an empty patch. */
function decodeStoredValues(value: unknown): StoredSettingsPatch {
  return isRecord(value) ? value : {};
}

function applyStoredScalars(target: UserSettings, values: StoredSettingsPatch): void {
  for (const key of SCALAR_KEYS) {
    applyScalar(target, key, values[key]);
  }
}

/** A missing or outdated record starts from the schema defaults. */
const store = createStore<StoredSettingsPatch>({
  key: STORAGE_KEYS.settings,
  version: VERSION,
  empty: () => ({}),
  decode: decodeStoredValues,
});

/** Merge one stored patch over the defaults, salvaging each scalar through the schema. */
export function settingsFromStored(values: StoredSettingsPatch): Readonly<UserSettings> {
  const merged: UserSettings = { ...DEFAULT_SETTINGS };
  applyStoredScalars(merged, values);
  return Object.freeze({
    ...merged,
    keymap: freezeKeymap(sanitizeKeymapPatch(DEFAULT_SETTINGS.keymap, values.keymap)),
  });
}

export function loadSettings(): Readonly<UserSettings> {
  return settingsFromStored(store.read());
}

function sameKeymap(a: UserSettings["keymap"], b: UserSettings["keymap"]): boolean {
  return KEY_ACTIONS.every(
    ({ action }) =>
      a[action].length === b[action].length &&
      a[action].every((key, index) => key === b[action][index]),
  );
}

function sameSettings(a: Readonly<UserSettings>, b: Readonly<UserSettings>): boolean {
  return SCALAR_KEYS.every((key) => Object.is(a[key], b[key])) && sameKeymap(a.keymap, b.keymap);
}

let current: Readonly<UserSettings> = loadSettings();

// The log tail reads the debug preference through this gate; registering it here keeps the
// log → settings → emitter → log import triangle out of the module graph.
setDebugGate(() => current.debug);

// Another tab's saved settings apply here without a reload; an identical record stays silent.
store.subscribeExternal((patch) => {
  const next = settingsFromStored(patch);
  if (sameSettings(next, current)) {
    return;
  }
  current = next;
  settingsChanged.emit(current);
});

export function getSettings(): Readonly<UserSettings> {
  return current;
}

/**
 * Apply several settings at once; listeners fire once for the merged snapshot.
 *
 * The keymap is copied first, so neither the caller's arrays nor the previous snapshot can be
 * mutated through the new one.
 */
export function updateSettings(patch: Partial<UserSettings>): void {
  const next: UserSettings = { ...current };
  for (const key of SCALAR_KEYS) {
    if (patch[key] !== undefined) {
      applyScalar(next, key, patch[key]);
    }
  }
  if (patch.keymap !== undefined) {
    const sanitized = sanitizeKeymapPatch(current.keymap, patch.keymap);
    next.keymap = sameKeymap(sanitized, current.keymap) ? current.keymap : freezeKeymap(sanitized);
  }
  if (sameSettings(next, current)) {
    return;
  }
  current = Object.freeze(next);
  store.write(current);
  settingsChanged.emit(current);
}

export function updateSetting<K extends keyof UserSettings>(key: K, value: UserSettings[K]): void {
  updateSettings({ [key]: value });
}

export function onSettingsChange(
  listener: (settings: Readonly<UserSettings>) => void,
): Unsubscribe {
  return settingsChanged.subscribe(listener);
}

/** Whether a keyboard event is bound to a reader action in the current keymap. */
export function isKey(e: KeyboardEvent, action: KeyAction): boolean {
  // Ctrl, Meta and Alt belong to the browser or an app shortcut. Shift is not checked because
  // `KeyboardEvent.key` already reports the shifted symbol (`?`) or letter (`D`).
  if (e.ctrlKey || e.metaKey || e.altKey) {
    return false;
  }
  const key = normalizeKey(e.key);
  return key !== null && getSettings().keymap[action].includes(key);
}
