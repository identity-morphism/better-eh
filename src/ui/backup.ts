/**
 * Full-profile backup: the file shape, its parser, and the collect/merge orchestration.
 *
 * Settings keep the settings parser's strict validation (`settings-io`); each data section is owned
 * by its data module, which exports its records and merges a backup's back in. This module only
 * assembles the sections and reports what an import changed. A data section of the wrong shape
 * rejects the file before anything is applied, while junk inside a section is salvaged away by the
 * mergers.
 *
 * Every section is one row of {@link SECTIONS}: its JSON key, its outer shape, how to collect it
 * now, how to merge a file's copy back, and how an import reports it. Adding a section is one row.
 */

import { mergeLibraryEntries, snapshot as librarySnapshot } from "../data/library";
import { mergeQuickTags, quickTags } from "../data/quick-tags";
import { mergeRecentQueries, recentQueries } from "../data/search-history";
import { isRecord } from "../guards";
import { exportTagLearning, mergeTagLearning } from "../tags/usage";
import type { UserSettings } from "../types";
import { settingsFromRecord } from "./settings-io";

/** Merge-count phrasing for one applied count, e.g. `merged 2 library records`. */
type SummaryPhrase = (count: number) => string;

function mergedPhrase(noun: string): SummaryPhrase {
  return (count) => `merged ${count} ${noun}${count === 1 ? "" : "s"}`;
}

interface BackupSection {
  /** The section's key in the backup file. */
  readonly name: string;
  /** The section's outer shape: a list of records, or one record object. */
  readonly kind: "list" | "object";
  /** The section's records as they stand now. */
  readonly collect: () => unknown;
  /** Merge a parsed section back in; returns how much it applied. */
  readonly merge: (raw: unknown) => number;
  /** How an import reports this section's applied count. */
  readonly phrase: SummaryPhrase;
  /** Rows sharing a group report one summed count (the two tag-learning halves). */
  readonly group?: string;
}

/** Every local data section a full backup carries beside the settings, in file order. */
const SECTIONS: readonly BackupSection[] = [
  {
    name: "library",
    kind: "list",
    collect: () => [...librarySnapshot().values()],
    merge: (raw) => {
      const merged = mergeLibraryEntries(raw as readonly unknown[]);
      return merged.added + merged.updated;
    },
    phrase: mergedPhrase("library record"),
  },
  {
    name: "quickTags",
    kind: "list",
    collect: () => quickTags(),
    merge: (raw) => mergeQuickTags(raw as readonly unknown[]),
    phrase: mergedPhrase("quick tag"),
  },
  {
    name: "searchHistory",
    kind: "list",
    collect: () => recentQueries(),
    merge: (raw) => mergeRecentQueries(raw as readonly unknown[]),
    phrase: (count) => `merged ${count} recent ${count === 1 ? "search" : "searches"}`,
  },
  {
    name: "tagUsage",
    kind: "object",
    collect: () => exportTagLearning().usage,
    merge: (raw) => mergeTagLearning({ usage: raw }).usage,
    phrase: mergedPhrase("tag-learning record"),
    group: "tagLearning",
  },
  {
    name: "tagCompletions",
    kind: "object",
    collect: () => exportTagLearning().completions,
    merge: (raw) => mergeTagLearning({ completions: raw }).completions,
    phrase: mergedPhrase("tag-learning record"),
    group: "tagLearning",
  },
];

/** Serialize the settings plus every local data section into one backup file. */
export function serializeBackup(
  settings: Readonly<UserSettings>,
  sections: Readonly<Record<string, unknown>>,
): string {
  const record: Record<string, unknown> = {
    app: "better-eh",
    kind: "backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    values: settings,
  };
  for (const section of SECTIONS) {
    record[section.name] = sections[section.name];
  }
  return JSON.stringify(record, null, 2);
}

/** A parsed backup: validated settings plus the raw data sections (salvaged again on merge). */
export interface ParsedBackup {
  readonly settings: UserSettings;
  /** Section records by backup key; a section the file did not carry is absent. */
  readonly sections: Readonly<Record<string, unknown>>;
}

type BackupImportResult = { ok: true; backup: ParsedBackup } | { ok: false; error: string };

/**
 * Parse a backup file (or a settings-only export from an older version). The text is parsed once;
 * settings validate through the settings parser over that same record.
 */
export function parseBackup(text: string): BackupImportResult {
  let record: unknown;
  try {
    record = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!isRecord(record)) {
    return { ok: false, error: "That file does not contain a settings object." };
  }
  const settings = settingsFromRecord(record);
  if (!settings.ok) {
    return settings;
  }
  const sections: Record<string, unknown> = {};
  for (const section of SECTIONS) {
    const value = record[section.name];
    if (value === undefined) {
      continue;
    }
    const valid = section.kind === "list" ? Array.isArray(value) : isRecord(value);
    if (!valid) {
      return { ok: false, error: `"${section.name}" must be a ${section.kind}.` };
    }
    sections[section.name] = value;
  }
  return { ok: true, backup: { settings: settings.settings, sections } };
}

/** Every local data section as it stands now, ready to serialize beside the settings. */
export function collectBackupSections(): Record<string, unknown> {
  const sections: Record<string, unknown> = {};
  for (const section of SECTIONS) {
    sections[section.name] = section.collect();
  }
  return sections;
}

/** The current settings plus all local data, as one backup file's contents. */
export function serializeCurrentBackup(settings: Readonly<UserSettings>): string {
  return serializeBackup(settings, collectBackupSections());
}

/**
 * Merge a parsed backup's data sections into the live stores. Returns a summary of what changed (""
 * when the file carried no new data), for the import status line.
 */
export function applyBackupSections(backup: ParsedBackup): string {
  const phrases: SummaryPhrase[] = [];
  const counts: number[] = [];
  const groups: Array<string | undefined> = [];
  for (const section of SECTIONS) {
    const raw = backup.sections[section.name];
    if (raw === undefined) {
      continue;
    }
    const applied = section.merge(raw);
    if (applied <= 0) {
      continue;
    }
    const last = phrases.length - 1;
    if (section.group !== undefined && groups[last] === section.group && last >= 0) {
      counts[last] = (counts[last] ?? 0) + applied;
    } else {
      phrases.push(section.phrase);
      counts.push(applied);
      groups.push(section.group);
    }
  }
  return phrases.map((phrase, index) => phrase(counts[index] ?? 0)).join(", ");
}
