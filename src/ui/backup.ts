/**
 * Full-profile backup: the file shape, its parser, and the collect/merge orchestration.
 *
 * Settings keep the settings parser's strict validation (`settings-io`); each data section is owned
 * by its data module, which exports its records and merges a backup's back in. This module only
 * assembles the sections and reports what an import changed. A data section of the wrong shape
 * rejects the file before anything is applied, while junk inside a section is salvaged away by the
 * mergers.
 */

import type { LibraryEntry } from "../data/library";
import { mergeLibraryEntries, snapshot as librarySnapshot } from "../data/library";
import type { QuickTag } from "../data/quick-tags";
import { mergeQuickTags, quickTags } from "../data/quick-tags";
import type { RecentQuery } from "../data/search-history";
import { mergeRecentQueries, recentQueries } from "../data/search-history";
import { isRecord } from "../guards";
import { exportTagLearning, mergeTagLearning } from "../tags/usage";
import type { TimedCount } from "../tags/usage";
import type { UserSettings } from "../types";
import { settingsFromRecord } from "./settings-io";

/** The browser-local data sections a full backup carries beside the settings. */
export interface BackupSections {
  readonly library: readonly LibraryEntry[];
  readonly quickTags: readonly QuickTag[];
  readonly searchHistory: readonly RecentQuery[];
  readonly tagUsage: Readonly<Record<string, TimedCount>>;
  readonly tagCompletions: Readonly<Record<string, TimedCount>>;
}

/** Serialize the settings plus every local data section into one backup file. */
export function serializeBackup(
  settings: Readonly<UserSettings>,
  sections: BackupSections,
): string {
  return JSON.stringify(
    {
      app: "better-eh",
      kind: "backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      values: settings,
      library: sections.library,
      quickTags: sections.quickTags,
      searchHistory: sections.searchHistory,
      tagUsage: sections.tagUsage,
      tagCompletions: sections.tagCompletions,
    },
    null,
    2,
  );
}

/** A parsed backup: validated settings plus the raw data sections (salvaged again on merge). */
export interface ParsedBackup {
  readonly settings: UserSettings;
  readonly library?: readonly unknown[] | undefined;
  readonly quickTags?: readonly unknown[] | undefined;
  readonly searchHistory?: readonly unknown[] | undefined;
  readonly tagUsage?: unknown;
  readonly tagCompletions?: unknown;
}

type BackupImportResult = { ok: true; backup: ParsedBackup } | { ok: false; error: string };

function sectionError(name: string, kind: "list" | "object"): string {
  return `"${name}" must be a ${kind}.`;
}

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
  const listSection = (name: string): readonly unknown[] | string | undefined => {
    const value = record[name];
    if (value === undefined) {
      return undefined;
    }
    return Array.isArray(value) ? value : sectionError(name, "list");
  };
  const recordSection = (name: string): unknown => {
    const value = record[name];
    return value === undefined || isRecord(value) ? value : sectionError(name, "object");
  };
  const library = listSection("library");
  if (typeof library === "string") {
    return { ok: false, error: library };
  }
  const importedQuickTags = listSection("quickTags");
  if (typeof importedQuickTags === "string") {
    return { ok: false, error: importedQuickTags };
  }
  const searchHistory = listSection("searchHistory");
  if (typeof searchHistory === "string") {
    return { ok: false, error: searchHistory };
  }
  const tagUsage = recordSection("tagUsage");
  if (typeof tagUsage === "string") {
    return { ok: false, error: tagUsage };
  }
  const tagCompletions = recordSection("tagCompletions");
  if (typeof tagCompletions === "string") {
    return { ok: false, error: tagCompletions };
  }
  return {
    ok: true,
    backup: {
      settings: settings.settings,
      library,
      quickTags: importedQuickTags,
      searchHistory,
      tagUsage,
      tagCompletions,
    },
  };
}

/** Every local data section as it stands now, ready to serialize beside the settings. */
export function collectBackupSections(): BackupSections {
  const learning = exportTagLearning();
  return {
    library: [...librarySnapshot().values()],
    quickTags: quickTags(),
    searchHistory: recentQueries(),
    tagUsage: learning.usage,
    tagCompletions: learning.completions,
  };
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
  const parts: string[] = [];
  if (backup.library !== undefined) {
    const merged = mergeLibraryEntries(backup.library);
    const applied = merged.added + merged.updated;
    if (applied > 0) {
      parts.push(`merged ${applied} library record${applied === 1 ? "" : "s"}`);
    }
  }
  if (backup.quickTags !== undefined) {
    const added = mergeQuickTags(backup.quickTags);
    if (added > 0) {
      parts.push(`merged ${added} quick tag${added === 1 ? "" : "s"}`);
    }
  }
  if (backup.searchHistory !== undefined) {
    const added = mergeRecentQueries(backup.searchHistory);
    if (added > 0) {
      parts.push(`merged ${added} recent ${added === 1 ? "search" : "searches"}`);
    }
  }
  if (backup.tagUsage !== undefined || backup.tagCompletions !== undefined) {
    const learning = mergeTagLearning({
      usage: backup.tagUsage,
      completions: backup.tagCompletions,
    });
    const applied = learning.usage + learning.completions;
    if (applied > 0) {
      parts.push(`merged ${applied} tag-learning record${applied === 1 ? "" : "s"}`);
    }
  }
  return parts.join(", ");
}
