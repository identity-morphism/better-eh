/**
 * Refresh the tag-popularity snapshot.
 *
 * Downloads the latest `e-hentai-tag-count` release, keeps the tags that can affect ranking (at
 * least {@link MIN_POPULARITY} galleries, plus every language and location tag), encodes them with
 * `text-codec`, and writes the gzipped text asset `assets/tag-counts.txt.gz` fetched at runtime.
 *
 * The weekly workflow commits just the asset, so data refreshes do not require a userscript
 * release.
 *
 * `bun run update:tag-counts` refreshes the asset. `--check` re-encodes the upstream release and
 * fails without writing when the checked-in asset differs.
 */

import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

import { TAG_NAMESPACES, tagIdentity } from "../src/tags/model";
import { encodeTagCountsText } from "../src/tags/text-codec";
import {
  assetBody,
  assetTextUnchanged,
  bodySha12,
  reportOutcome,
  stableBuiltAt,
  writeAssetIfChanged,
} from "./asset-file";
import { ROOT } from "./root";

const SOURCE_URL =
  "https://github.com/mokurin000/e-hentai-tag-count/releases/latest/download/tagname_count.csv.gz";
const ASSET_PATH = join(ROOT, "assets", "tag-counts.txt.gz");
const MIN_POPULARITY = 1000;

/** Small namespaces whose complete vocabulary is kept regardless of count. */
const ALWAYS_INCLUDE: Readonly<Record<string, true>> = { language: true, location: true };

const NAMESPACE_IDS = new Set<string>(TAG_NAMESPACES.map((namespace) => namespace.id));

/**
 * Parse the upstream `tag_name,len` CSV into tag identities and counts.
 *
 * The same key in two namespaces stays two entries, each counted for its own namespace. Unknown
 * namespaces are ignored, and tags below the threshold are dropped unless their namespace is always
 * kept.
 */
export function parseTagCountsCsv(csv: string, minCount = MIN_POPULARITY): Map<string, number> {
  const counts = new Map<string, number>();
  const lines = csv.split("\n");

  for (let position = 1; position < lines.length; position++) {
    const line = lines[position];
    if (!line) {
      continue;
    }
    const comma = line.lastIndexOf(",");
    if (comma < 0) {
      continue;
    }
    const value = Number(line.slice(comma + 1));
    if (!Number.isFinite(value) || value <= 0) {
      continue;
    }

    const name = line.slice(0, comma).trim();
    const colon = name.indexOf(":");
    const namespace = colon > 0 ? name.slice(0, colon) : "other";
    if (!NAMESPACE_IDS.has(namespace)) {
      continue;
    }
    if (value < minCount && ALWAYS_INCLUDE[namespace] !== true) {
      continue;
    }

    const rawKey = colon > 0 ? name.slice(colon + 1) : name;
    if (rawKey.trim() === "") {
      continue;
    }
    const identity = tagIdentity(namespace, rawKey);
    counts.set(identity, (counts.get(identity) ?? 0) + value);
  }

  if (counts.size === 0) {
    throw new Error("Tag count data is empty");
  }
  return counts;
}

async function main(): Promise<void> {
  const check = Bun.argv.includes("--check");

  // The stable `latest` URL redirects to a versioned asset; read the first redirect so the log
  // records which release was written.
  const head = await fetch(SOURCE_URL, {
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
  });
  const release =
    /\/download\/([^/]+)\//u.exec(head.headers.get("location") ?? "")?.[1] ?? "latest";

  const response = await fetch(SOURCE_URL, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    throw new Error(`Tag count download failed (HTTP ${response.status})`);
  }
  const csv = gunzipSync(new Uint8Array(await response.arrayBuffer())).toString("utf8");
  if (!csv.startsWith("tag_name,")) {
    throw new Error("Tag count download was not the expected CSV");
  }

  const counts = parseTagCountsCsv(csv);
  const draft = encodeTagCountsText(counts, { builtAt: "", sha12: bodySha12 });
  const builtAt = await stableBuiltAt(ASSET_PATH, "counts", assetBody(draft));
  const text = encodeTagCountsText(counts, { builtAt, sha12: bodySha12 });
  const bytes = gzipSync(text, { level: 9 });

  const outcome = (await assetTextUnchanged(ASSET_PATH, text))
    ? "unchanged"
    : await writeAssetIfChanged(ASSET_PATH, bytes, { check });
  reportOutcome(outcome, {
    label: "Tag counts",
    command: "update:tag-counts",
    detail:
      outcome === "written"
        ? `assets/tag-counts.txt.gz: ${counts.size} tags, max ${Math.max(...counts.values())}, ${bytes.length} bytes (release ${release})`
        : `${counts.size} tags, release ${release}`,
  });
}

if (import.meta.main) {
  await main();
}
