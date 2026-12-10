import type { Unsubscribe } from "./emitter";
import { createEmitter } from "./emitter";
import { isRecord } from "./guards";
import { defaultKeymap, freezeKeymap, KEY_ACTIONS, sanitizeKeymapPatch } from "./keymap-schema";
import { setDebugGate } from "./log";
import {
  applyScalar,
  defaultScalars,
  SCALAR_KEYS,
  type StoredSettingsPatch,
} from "./settings-schema";
import { STORAGE_KEYS } from "./storage-keys";
import { createStore, gmStorage } from "./store";
import type { StoreOptions } from "./store";
import type { UserSettings } from "./types";

const VERSION = 2;

const settingsChanged = createEmitter<Readonly<UserSettings>>();

export const DEFAULT_SETTINGS: UserSettings = Object.freeze({
  ...defaultScalars(),
  keymap: defaultKeymap(),
});

const gm = gmStorage();

/** The stored patch, salvaged field by field downstream; anything else is an empty patch. */
function decodeStoredValues(value: unknown): StoredSettingsPatch {
  return isRecord(value) ? value : {};
}

/** Store options: a missing or outdated record starts from the schema defaults. */
function settingsOptions(): StoreOptions<StoredSettingsPatch> {
  return {
    key: STORAGE_KEYS.settings,
    version: VERSION,
    empty: () => ({}),
    decode: decodeStoredValues,
  };
}

function applyStoredScalars(target: UserSettings, values: StoredSettingsPatch): void {
  for (const key of SCALAR_KEYS) {
    applyScalar(target, key, values[key]);
  }
}

const store = createStore(settingsOptions(), gm);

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

let current: Readonly<UserSettings> = loadSettings();

// The log tail reads the debug preference through this gate; registering it here keeps the
// log → settings → emitter → log import triangle out of the module graph.
setDebugGate(() => current.debug);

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
  const unchanged =
    SCALAR_KEYS.every((key) => Object.is(next[key], current[key])) &&
    next.keymap === current.keymap;
  if (unchanged) {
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
