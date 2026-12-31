import { isRecord } from "./guards";

/**
 * Which view an action fires in. Two actions may share one key only when no view handles both,
 * which is what lets `F` toggle fit-height in the reader and open the reader from a gallery.
 */
export type KeyScope = "reader" | "gallery" | "feed" | "any";

/**
 * Every bindable action, its label, the view it fires in, and its factory defaults. `KeyAction` and
 * `KeyMap` derive from this table, so an action missing from a keymap is a compile error.
 */
export const KEY_ACTIONS = [
  { action: "next", label: "Next page", scope: "any", defaults: ["D", "ARROWRIGHT"] },
  { action: "prev", label: "Previous page", scope: "any", defaults: ["A", "ARROWLEFT"] },
  { action: "read", label: "Open the reader from a gallery", scope: "gallery", defaults: ["F"] },
  { action: "fit", label: "Toggle fit / natural width", scope: "reader", defaults: ["F"] },
  { action: "gallery", label: "Back to gallery", scope: "reader", defaults: ["Q", "ESCAPE"] },
  { action: "up", label: "Scroll up", scope: "reader", defaults: ["W", "ARROWUP"] },
  { action: "down", label: "Scroll down", scope: "reader", defaults: ["S", "ARROWDOWN"] },
  { action: "reload", label: "Reload image", scope: "reader", defaults: ["R"] },
  { action: "help", label: "Toggle shortcuts", scope: "reader", defaults: ["?"] },
  { action: "first", label: "First page", scope: "reader", defaults: ["HOME"] },
  { action: "last", label: "Last page", scope: "reader", defaults: ["END"] },
  { action: "jump", label: "Go to page", scope: "reader", defaults: ["G"] },
  { action: "thumbs", label: "Show or hide thumbnails", scope: "reader", defaults: ["T"] },
  { action: "layout", label: "Switch page layout", scope: "reader", defaults: ["M"] },
  { action: "cardNext", label: "Select next result", scope: "feed", defaults: ["J"] },
  { action: "cardPrev", label: "Select previous result", scope: "feed", defaults: ["K"] },
] as const satisfies ReadonlyArray<{
  action: string;
  label: string;
  scope: KeyScope;
  defaults: readonly string[];
}>;

/** Whether two actions can fire in the same view, which makes one key bound to both ambiguous. */
export function scopesOverlap(a: KeyScope, b: KeyScope): boolean {
  return a === "any" || b === "any" || a === b;
}

/** Every action the reader can bind. */
export type KeyAction = (typeof KEY_ACTIONS)[number]["action"];

/** One key list per action. */
export type KeyMap = Record<KeyAction, string[]>;

/**
 * One policy for captured and imported bindings: single keys of at most `MAX_KEY_LENGTH`
 * characters, and at most `MAX_KEYS_PER_ACTION` per action. Ctrl, Meta and Alt are reserved for the
 * browser and app shortcuts; Shift is part of the effective `KeyboardEvent.key` (`?`, `D`), so a
 * binding stores that key, never a modifier combination.
 */
export const MAX_KEYS_PER_ACTION = 8;
const MAX_KEY_LENGTH = 32;

/** `KeyboardEvent.key` values that modify another key; capture ignores them. */
export const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  "Alt",
  "AltGraph",
  "CapsLock",
  "Control",
  "Fn",
  "FnLock",
  "Hyper",
  "Meta",
  "NumLock",
  "OS",
  "ScrollLock",
  "Shift",
  "Super",
  "Symbol",
  "SymbolLock",
]);

/**
 * Normalize one captured or imported key to its stored form: trimmed and uppercased. Returns null
 * for entries the binding policy rejects (empty, overlong, modifiers, combinations, and Space).
 *
 * Space is the reader's fixed scroll key, so it is never bindable: a stored binding for it could
 * only take precedence over scrolling, and one captured while adding a `gallery` key reads as "back
 * to gallery" and ejects the reader on every space press. Rejecting it here drops such a binding
 * from a stored keymap as well, since {@link sanitizeKeymapPatch} normalizes every entry it reads.
 */
const MODIFIER_KEYS_UPPER: ReadonlySet<string> = new Set(
  [...MODIFIER_KEYS].map((name) => name.toUpperCase()),
);

export function normalizeKey(entry: string): string | null {
  const key = entry.trim();
  if (key === "" || key.length > MAX_KEY_LENGTH || MODIFIER_KEYS_UPPER.has(key.toUpperCase())) {
    return null;
  }
  // A combination (`ctrl+k`) can never match a captured `KeyboardEvent.key`, and the runtime
  // rejects Ctrl/Meta/Alt outright, so storing one would keep a dead binding. The literal `+`
  // key is a single character and stays bindable.
  if (key.length > 1 && key.includes("+")) {
    return null;
  }
  return key.toUpperCase();
}

/** Whether an imported entry names a modifier key on its own (case-insensitive, trimmed). */
export function isModifierKey(entry: string): boolean {
  return MODIFIER_KEYS_UPPER.has(entry.trim().toUpperCase());
}

function validKeyEntries(value: unknown): string[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const entries: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") {
      continue;
    }
    const key = normalizeKey(entry);
    if (key === null) {
      continue;
    }
    if (!entries.includes(key)) {
      entries.push(key);
    }
    if (entries.length >= MAX_KEYS_PER_ACTION) {
      break;
    }
  }
  return entries;
}

/**
 * Salvage a stored or imported keymap patch, one action at a time.
 *
 * Each known action with an array value keeps its valid entries (see {@link validKeyEntries}), so
 * one malformed action cannot discard the valid customizations beside it. Actions whose value is
 * not an array keep the base map's bindings; unknown actions are dropped.
 */
export function sanitizeKeymapPatch(base: KeyMap, value: unknown): KeyMap {
  const next = copyKeymap(base);
  if (!isRecord(value)) {
    return next;
  }
  for (const { action } of KEY_ACTIONS) {
    const entries = validKeyEntries(value[action]);
    if (entries !== null) {
      next[action] = entries;
    }
  }
  return next;
}

/** A mutable copy, so neither the caller nor the previous snapshot shares an array. */
export function copyKeymap(keymap: KeyMap): KeyMap {
  const copy = {} as KeyMap;
  for (const { action } of KEY_ACTIONS) {
    copy[action] = [...keymap[action]];
  }
  return copy;
}

/** Freeze every binding array and the map itself. */
export function freezeKeymap(keymap: KeyMap): KeyMap {
  for (const keys of Object.values(keymap)) {
    Object.freeze(keys);
  }
  return Object.freeze(keymap);
}

/** Build a fresh, frozen keymap from {@link KEY_ACTIONS}. */
export function defaultKeymap(): KeyMap {
  const keymap = {} as KeyMap;
  for (const { action, defaults } of KEY_ACTIONS) {
    keymap[action] = [...defaults];
  }
  return freezeKeymap(keymap);
}

/** The factory's frozen instance, used by the reset-to-defaults menu command. */
export const DEFAULT_KEYMAP: KeyMap = defaultKeymap();
