import { describe, expect, test } from "bun:test";

import { getLibraryEntry, recordProgress } from "../../src/data/library";
import { mergeQuickTags, quickTags, replaceQuickTags } from "../../src/data/quick-tags";
import { mergeRecentQueries, recentQueries, rememberQuery } from "../../src/data/search-history";
import { DEFAULT_SETTINGS } from "../../src/settings";
import { applyBackupSections, parseBackup, serializeBackup } from "../../src/ui/backup";
import type { BackupSections } from "../../src/ui/backup";
import { serializeSettings } from "../../src/ui/settings-io";

const EMPTY_SECTIONS: BackupSections = {
  library: [],
  quickTags: [],
  searchHistory: [],
  tagUsage: {},
  tagCompletions: {},
};

describe("parseBackup", () => {
  test("round-trips a full backup with its data sections", () => {
    const text = serializeBackup(
      { ...DEFAULT_SETTINGS, gap: 21 },
      {
        ...EMPTY_SECTIONS,
        library: [{ gid: "1", token: "a1", firstSeenAt: 10 }],
      },
    );
    const result = parseBackup(text);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.backup.settings.gap).toBe(21);
    expect(result.backup.library).toHaveLength(1);
    expect(result.backup.quickTags).toEqual([]);
  });

  test("accepts a settings-only export from an older version", () => {
    const result = parseBackup(serializeSettings({ ...DEFAULT_SETTINGS, gap: 9 }));
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.backup.settings.gap).toBe(9);
    expect(result.backup.library).toBeUndefined();
    expect(result.backup.quickTags).toBeUndefined();
  });

  test("rejects a data section of the wrong shape before anything applies", () => {
    const text = JSON.stringify({
      app: "better-eh",
      values: { gap: 12 },
      library: { gid: "1" },
    });
    expect(parseBackup(text)).toEqual({ ok: false, error: '"library" must be a list.' });
  });
});

describe("mergeQuickTags", () => {
  test("keeps the newest save per name and counts only new names", () => {
    replaceQuickTags([{ name: "Old", query: "female:old", savedAt: 10 }]);
    const added = mergeQuickTags([
      { name: " old ", query: "female:newer", savedAt: 20 },
      { name: "Fresh", query: "male:fresh", savedAt: 5 },
      { name: "", query: "female:blank", savedAt: 30 },
      "junk",
    ]);
    expect(added).toBe(1);
    expect(quickTags()).toEqual([
      { name: "old", query: "female:newer", savedAt: 20 },
      { name: "Fresh", query: "male:fresh", savedAt: 5 },
    ]);
  });
});

describe("applyBackupSections", () => {
  test("merges library, quick tags, history, and learning from one file", () => {
    recordProgress("https://e-hentai.org/g/111/aaaa/", {
      pageUrl: "https://e-hentai.org/s/hash/4-111",
      pageNum: 4,
      counterText: "4 / 10",
      title: "Local",
    });
    rememberQuery("local query");

    const text = serializeBackup(DEFAULT_SETTINGS, {
      library: [
        {
          gid: "222",
          token: "bbbb",
          firstSeenAt: 10,
          title: "Remote",
          queuedAt: 20,
        },
      ],
      quickTags: [{ name: "Imported", query: "female:remote", savedAt: 30 }],
      searchHistory: [
        { text: "remote query", usedAt: Date.now() },
        { text: "stale query", usedAt: 1 },
      ],
      tagUsage: { "female:remote": { count: 3, lastUsed: 40 } },
      tagCompletions: {},
    });
    const parsed = parseBackup(text);
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }

    const summary = applyBackupSections(parsed.backup);
    expect(summary).toContain("merged 1 library record");
    expect(summary).toContain("merged 1 quick tag");
    expect(summary).toContain("merged 1 recent search");
    expect(summary).toContain("merged 1 tag-learning record");

    expect(getLibraryEntry("https://e-hentai.org/g/222/bbbb/")?.title).toBe("Remote");
    expect(quickTags().map((tag) => tag.name)).toContain("Imported");
    expect(recentQueries().map((query) => query.text)).toContain("remote query");
  });

  test("recent-query merge dedupes by normalized text and keeps the newest use", () => {
    const now = Date.now();
    rememberQuery("Local Query", now - 1000);
    const added = mergeRecentQueries(
      [
        { text: "LOCAL  QUERY", usedAt: now },
        { text: "another search", usedAt: now },
      ],
      now + 1000,
    );
    expect(added).toBe(1);
    expect(recentQueries(now + 1000)[0]?.text).toBe("LOCAL QUERY");
  });
});
