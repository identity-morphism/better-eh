/** Shape guards shared by the persistence modules. */

/** A non-null, non-array object, the shape every stored record is checked against. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One field of a record payload, or undefined when the payload is not a record holding the key. */
export function recordField(data: unknown, key: string): unknown {
  return isRecord(data) && key in data ? data[key] : undefined;
}

/**
 * A whole-string decimal number: optional sign, digits with an optional fraction, optional
 * exponent.
 */
const NUMERIC_STRING = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * One numeric field of a record payload, else null.
 *
 * A string must be numeric in full: `"12abc"` is junk, not 12, so a trailing suffix never leaks a
 * partial value into a rating or a vote. This whole-string salvage exists for the site's own JSON
 * API boundary (gallery actions); stored-record decoders reject strings and keep numbers only, so a
 * hand-edited or foreign payload cannot smuggle a string past validation.
 */
export function numberField(data: unknown, key: string): number | null {
  const value = recordField(data, key);
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (text !== "" && NUMERIC_STRING.test(text)) {
      const parsed = Number(text);
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

/** A finite number (NaN and the infinities are junk in every stored record). */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Milliseconds in a day; TTLs are written in days. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Code-unit string order, the one comparator every sorted list here uses. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A capacity limit: finite values floor and never go below zero; anything else is zero. */
export function normalizeLimit(limit: number): number {
  return Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
}
