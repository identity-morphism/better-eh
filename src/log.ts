/** Prefix shared by every console line the script writes. */
const LOG_TAG = "[Better EH]";

/** Keep the diagnostic tail small enough to paste into an issue. */
const MAX_EVENTS = 128;
const MAX_MESSAGE = 1024;

export interface LogEvent {
  at: string;
  level: "log" | "warn" | "error";
  message: string;
}

const events: LogEvent[] = [];

function describe(value: unknown): string {
  if (value instanceof Error) {
    return value.stack ?? `${value.name}: ${value.message}`;
  }
  if (typeof value === "string") {
    return value;
  }
  try {
    return String(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

function record(level: LogEvent["level"], args: unknown[]): void {
  const message = args.map(describe).join(" ").slice(0, MAX_MESSAGE);
  events.push({ at: new Date().toISOString(), level, message });
  if (events.length > MAX_EVENTS) {
    events.splice(0, events.length - MAX_EVENTS);
  }
}

/** The recent lines, oldest first. Bounded; the diagnostics report reads this. */
export function recentEvents(): readonly LogEvent[] {
  return Object.freeze([...events]);
}

/** Start a fresh tail, used by tests and when the user clears diagnostics. */
export function clearEventLog(): void {
  events.length = 0;
}

/** Record an uncaught error even when debug logging is off. */
export function recordError(error: unknown, source = "error"): void {
  record("error", [source, error]);
}

/**
 * Whether debug lines reach the console. Settings owns the preference; it registers the gate here
 * once at startup so this module needs no settings import (settings imports the emitter, and the
 * emitter records through this module — a static cycle either way round).
 */
let debugGate: () => boolean = () => false;

/** Register the settings-backed debug gate; called once by the settings module. */
export function setDebugGate(gate: () => boolean): void {
  debugGate = gate;
}

export function log(...args: unknown[]): void {
  record("log", args);
  if (debugGate()) {
    console.log(LOG_TAG, ...args);
  }
}

export function warn(...args: unknown[]): void {
  record("warn", args);
  if (debugGate()) {
    console.warn(LOG_TAG, ...args);
  }
}

/** Record and print a startup/navigation failure, whether or not debug logging is on. */
export function fail(...args: unknown[]): void {
  record("error", args);
  console.error(LOG_TAG, ...args);
}
