/**
 * The one draft engine behind the settings form.
 *
 * A control joins the draft by exposing a binding: a stable key, a read of its current value and a
 * write of a baseline value back into the control. The engine owns the snapshot taken when the
 * draft is created, so dirty comparison, Reset and the rebase after a successful save all have one
 * implementation. The site's uconfig form and the userscript panel bind into the same instance in
 * the settings view; tests wrap a panel's bindings in an instance of their own.
 */

/**
 * One control's draft interface. Both halves of the settings page compose these, so a control only
 * needs to know how to read itself and how to restore a value.
 */
export interface DraftBinding<T = unknown> {
  /** Unique within a draft. */
  readonly key: string;
  read(): T;
  /** Restore a baseline value without dispatching DOM events. */
  write(value: T): void;
  /** Compare a current value with the baseline; `Object.is` when omitted. */
  equals?(a: T, b: T): boolean;
}

interface SettingsDraftOptions {
  bindings: readonly DraftBinding[];
  /** Called after reset and rebase, once the controls have been repainted. */
  onChange?: (() => void) | undefined;
}

export interface SettingsDraft {
  /** Whether any binding differs from the baseline. */
  isDirty(): boolean;
  /** The current values that differ from the baseline. */
  changed(): Map<string, unknown>;
  /** Write the baseline back through the bindings. */
  reset(): void;
  /**
   * Capture the controls' current values as the new baseline.
   *
   * `saved` names the values that actually reached the server. They replace the captured value for
   * their keys, so an edit typed while the request was in flight stays dirty instead of being
   * marked saved and then lost on reload.
   */
  rebase(saved?: ReadonlyMap<string, unknown>): void;
}

/** One binding's baseline comparison, shared by `changed` and `isDirty` so they cannot drift. */
function isSame(binding: DraftBinding, value: unknown, previous: unknown): boolean {
  return binding.equals ? binding.equals(value, previous) : Object.is(value, previous);
}

export function createSettingsDraft({ bindings, onChange }: SettingsDraftOptions): SettingsDraft {
  const baseline = new Map<string, unknown>();

  const changed = (): Map<string, unknown> => {
    const current = new Map<string, unknown>();
    for (const binding of bindings) {
      const value = binding.read();
      if (baseline.has(binding.key) && isSame(binding, value, baseline.get(binding.key))) {
        continue;
      }
      current.set(binding.key, value);
    }
    return current;
  };

  const capture = (): void => {
    baseline.clear();
    for (const binding of bindings) {
      baseline.set(binding.key, binding.read());
    }
  };

  /** Same answer as `changed().size > 0`, without building the map. */
  const isDirty = (): boolean => {
    for (const binding of bindings) {
      if (!baseline.has(binding.key)) {
        return true;
      }
      if (!isSame(binding, binding.read(), baseline.get(binding.key))) {
        return true;
      }
    }
    return false;
  };

  const draft: SettingsDraft = {
    isDirty,
    changed,
    reset: () => {
      for (const binding of bindings) {
        if (baseline.has(binding.key)) {
          binding.write(baseline.get(binding.key));
        }
      }
      onChange?.();
    },
    rebase: (saved) => {
      if (saved === undefined) {
        capture();
      } else {
        // Only what reached the server becomes the baseline; every other key keeps the baseline it
        // had, so a value typed during the request still reads as an unsaved change.
        for (const [key, value] of saved) {
          if (baseline.has(key)) {
            baseline.set(key, value);
          }
        }
      }
      onChange?.();
    },
  };

  capture();
  return draft;
}
