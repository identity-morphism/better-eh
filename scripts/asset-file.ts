/** Byte helpers shared by the asset-refresh scripts. */

import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

import { tagAssetHeader } from "../src/tags/text-codec";

/** First 12 hex characters of the SHA-256 of a text asset body, as its header records. */
export function bodySha12(body: string): string {
  return createHash("sha256").update(body).digest("hex").slice(0, 12);
}

/** The body of an encoded text asset: everything after its header line. */
export function assetBody(text: string): string {
  const newline = text.indexOf("\n");
  return newline === -1 ? text : text.slice(newline + 1);
}

/**
 * The `built=` stamp for a refreshed asset body.
 *
 * When the vendored asset already carries this exact body (same `source=` SHA), its stamp is
 * reused, so an upstream-unchanged weekly run produces byte-identical output and stays quiet. A new
 * body gets the current time. Unreadable or malformed existing assets fall back to now.
 */
export async function stableBuiltAt(
  path: string,
  kind: "index" | "counts",
  body: string,
): Promise<string> {
  const now = new Date().toISOString();
  try {
    const existing = await readExistingAsset(path);
    if (existing === null) {
      return now;
    }
    const header = tagAssetHeader(gunzipSync(existing).toString("utf8"), kind);
    return header.sourceSha === bodySha12(body) && header.builtAt !== "" ? header.builtAt : now;
  } catch {
    return now;
  }
}

/**
 * Whether the vendored asset already decompresses to `text`.
 *
 * Gzip bytes embed a build timestamp, so byte equality is the wrong test for "upstream unchanged":
 * the decompressed text is the asset's content, and equal text means the refresh is a no-op.
 */
export async function assetTextUnchanged(path: string, text: string): Promise<boolean> {
  try {
    const existing = await readExistingAsset(path);
    return existing !== null && gunzipSync(existing).toString("utf8") === text;
  } catch {
    return false;
  }
}

/** Read an existing asset, or null when it has not been vendored yet. */
export async function readExistingAsset(path: string): Promise<Uint8Array | null> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    return null;
  }
  return new Uint8Array(await file.arrayBuffer());
}

/** One refresh outcome: already current, stale under `--check`, or just written. */
export type AssetWriteOutcome = "unchanged" | "outdated" | "written";

/**
 * Write `bytes` to `path` only when they differ from what is already there.
 *
 * `"unchanged"`: the existing bytes already match. `"outdated"`: they differ and `check` is on, so
 * nothing was written and the caller fails its `--check` run. `"written"`: the file was
 * (re)written. Each refresh script keeps its own reporting around this one sequence.
 */
export async function writeAssetIfChanged(
  path: string,
  content: Uint8Array | string,
  options: { check?: boolean } = {},
): Promise<AssetWriteOutcome> {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const existing = await readExistingAsset(path);
  if (existing !== null && Buffer.compare(existing, bytes) === 0) {
    return "unchanged";
  }
  if (options.check === true) {
    return "outdated";
  }
  mkdirSync(dirname(path), { recursive: true });
  await Bun.write(path, bytes);
  return "written";
}

/**
 * Encode one refreshed asset and land it: draft-encode once to learn the stable `built=` stamp,
 * re-encode with it, gzip, and write unless the vendored text already matches. Each refresh script
 * keeps only its download, its parse, and its reporting around this sequence.
 */
export async function refreshAsset(
  path: string,
  kind: "index" | "counts",
  encode: (builtAt: string) => string,
  check: boolean,
): Promise<{ outcome: AssetWriteOutcome; text: string; bytes: Uint8Array }> {
  const draft = encode("");
  const builtAt = await stableBuiltAt(path, kind, assetBody(draft));
  const text = encode(builtAt);
  const bytes = gzipSync(text, { level: 9 });
  const outcome = (await assetTextUnchanged(path, text))
    ? "unchanged"
    : await writeAssetIfChanged(path, bytes, { check });
  return { outcome, text, bytes };
}

/**
 * Report one refresh outcome: exit 1 when the asset is outdated under `--check`, otherwise log the
 * written or unchanged line. `detail` is the stats tail each script already formats; the caller
 * picks the written tail (with path) or the unchanged tail (without it).
 */
export function reportOutcome(
  outcome: AssetWriteOutcome,
  options: { label: string; command: string; detail: string },
): void {
  if (outcome === "outdated") {
    console.error(`${options.label} is out of date; run \`bun run ${options.command}\`.`);
    process.exit(1);
  }
  if (outcome === "written") {
    console.log(`Wrote ${options.detail}`);
    return;
  }
  console.log(`${options.label} unchanged: ${options.detail}`);
}
