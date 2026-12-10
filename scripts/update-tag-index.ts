/**
 * Refresh the compact tag vocabulary.
 *
 * Downloads the EhTagTranslation `db.html.json` release (about 7 MB), keeps only namespace ids and
 * sorted tag keys, and writes the gzipped text asset `assets/tag-index.txt.gz` fetched at runtime.
 *
 * The weekly workflow commits just the asset, so vocabulary refreshes do not require a userscript
 * release.
 *
 * `bun run update:tag-index` refreshes the asset. `--check` re-encodes the upstream release and
 * fails without writing when the checked-in asset differs.
 */

import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { encodeTagVocabularyText } from "../src/tags/text-codec";
import { vocabularyGroups } from "../src/tags/vocabulary";
import {
  assetBody,
  assetTextUnchanged,
  bodySha12,
  reportOutcome,
  stableBuiltAt,
  writeAssetIfChanged,
} from "./asset-file";
import { ROOT } from "./root";

const MIRRORS = [
  "https://cdn.jsdelivr.net/gh/EhTagTranslation/DatabaseReleases@master/db.html.json",
  "https://raw.githubusercontent.com/EhTagTranslation/DatabaseReleases/master/db.html.json",
] as const;

const ASSET_PATH = join(ROOT, "assets", "tag-index.txt.gz");

async function download(): Promise<{ raw: unknown; source: string }> {
  for (const url of MIRRORS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { accept: "application/json" },
      });
      if (!response.ok) {
        console.warn(`Mirror returned HTTP ${response.status}: ${url}`);
        continue;
      }
      return { raw: await response.json(), source: url };
    } catch (error) {
      console.warn(`Mirror failed: ${url}`, error);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Could not download the tag vocabulary");
}

async function main(): Promise<void> {
  const check = Bun.argv.includes("--check");

  const { raw } = await download();
  const groups = vocabularyGroups(raw);
  const draft = encodeTagVocabularyText(groups, { builtAt: "", sha12: bodySha12 });
  const builtAt = await stableBuiltAt(ASSET_PATH, "index", assetBody(draft));
  const text = encodeTagVocabularyText(groups, { builtAt, sha12: bodySha12 });
  const bytes = gzipSync(text, { level: 9 });
  const tagCount = [...groups.values()].reduce((sum, keys) => sum + keys.length, 0);

  const revision =
    typeof raw === "object" && raw !== null && "head" in raw && typeof raw.head === "object"
      ? (() => {
          const head = raw.head;
          if (head === null || !("sha" in head) || typeof head.sha !== "string") {
            return "unknown";
          }
          return head.sha.slice(0, 12);
        })()
      : "unknown";

  const outcome = (await assetTextUnchanged(ASSET_PATH, text))
    ? "unchanged"
    : await writeAssetIfChanged(ASSET_PATH, bytes, { check });
  reportOutcome(outcome, {
    label: "Tag vocabulary",
    command: "update:tag-index",
    detail:
      outcome === "written"
        ? `assets/tag-index.txt.gz: ${tagCount} tags, ${bytes.length} bytes (revision ${revision})`
        : `${tagCount} tags, revision ${revision}`,
  });
}

if (import.meta.main) {
  await main();
}
