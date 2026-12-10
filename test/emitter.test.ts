import { describe, expect, test } from "bun:test";

import { createEmitter } from "../src/emitter";
import { clearEventLog, recentEvents } from "../src/log";

describe("createEmitter", () => {
  test("isolates a throwing listener from later listeners and the writer", () => {
    clearEventLog();
    const emitter = createEmitter<number>();
    const seen: number[] = [];
    emitter.subscribe(() => {
      throw new Error("listener boom");
    });
    emitter.subscribe((value) => seen.push(value));

    emitter.emit(7);

    expect(seen).toEqual([7]);
    const events = recentEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.level).toBe("error");
    expect(events[0]?.message).toContain("listener boom");
  });

  test("unsubscribe stops delivery", () => {
    const emitter = createEmitter<number>();
    const seen: number[] = [];
    const off = emitter.subscribe((value) => seen.push(value));
    emitter.emit(1);
    off();
    emitter.emit(2);
    expect(seen).toEqual([1]);
  });
});
