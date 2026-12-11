/**
 * Post-publication preflight.
 *
 * Run after the repository is public and the release tag is pushed. Confirms the raw data assets
 * are reachable with a CORS wildcard and match the local header source, that the release's
 * userscript asset carries the local version (also the URL Tampermonkey's update check reads). The
 * jsDelivr copies and the Sleazy Fork listing are compared too, but only as warnings: both syncs
 * lag master, so a mismatch there means "not yet", never "wrong release".
 */

import { join } from "node:path";
import { gunzipSync } from "node:zlib";

import { PROJECT_URL } from "../src/project";
import { assetUrls } from "../src/tags/tag-data";
import { tagAssetHeader } from "../src/tags/text-codec";
import { parseHeader, USERSCRIPT_FILE } from "./bundle-header";
import { readPackageJson, ROOT } from "./root";
import { readHeaderVersion } from "./version.ts";
const REPO = PROJECT_URL.replace("https://github.com/", "");
const ASSETS = [
  { name: "tag-index.txt.gz", kind: "index" },
  { name: "tag-counts.txt.gz", kind: "counts" },
] as const;
const LATEST = `https://github.com/${REPO}/releases/latest/download/${USERSCRIPT_FILE}`;
const SLEAZY_FORK = "https://sleazyfork.org/en/scripts/606064-better-eh/code.user.js";

/** A release check that could not confirm the published state. */
export class ReleaseCheckError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReleaseCheckError";
  }
}

function require(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new ReleaseCheckError(message);
  }
}

/** The `source=` header sha of a gzipped tag asset; fails the check when it cannot be read. */
function assetSourceSha(bytes: Uint8Array, kind: "index" | "counts", label: string): string {
  try {
    return tagAssetHeader(gunzipSync(bytes).toString("utf8"), kind).sourceSha;
  } catch (error) {
    throw new ReleaseCheckError(
      `${label} is not a valid gzipped tag asset: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function checkAsset(
  fetchImpl: typeof fetch,
  url: string,
  kind: "index" | "counts",
  expectedSha: string,
  log: (message: string) => void,
): Promise<void> {
  const response = await fetchImpl(url, { redirect: "follow" });
  require(response.status ===
    200, `${url} returned HTTP ${response.status} (repository public and tag pushed?)`);
  const allowOrigin = response.headers.get("access-control-allow-origin");
  require(allowOrigin ===
    "*", `${url} returned access-control-allow-origin: ${allowOrigin ?? "<missing>"}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const sourceSha = assetSourceSha(bytes, kind, url);
  require(sourceSha ===
    expectedSha, `${url} header source ${sourceSha || "<missing>"} does not match the local asset ${expectedSha}`);
  const length = Number(response.headers.get("content-length") ?? "0");
  log(`ok ${url} (${length > 0 ? `${length} bytes` : "200"}, CORS *, source ${sourceSha})`);
}

/**
 * Compare the version the Sleazy Fork listing serves.
 *
 * The listing syncs from this repository's bundle, so a mismatch only means its next sync has not
 * run yet. Report it without failing the publication check.
 */
async function checkListing(
  fetchImpl: typeof fetch,
  version: string,
  warn: (message: string) => void,
  log: (message: string) => void,
): Promise<void> {
  try {
    const response = await fetchImpl(SLEAZY_FORK, { redirect: "follow" });
    if (response.status !== 200) {
      warn(`warn ${SLEAZY_FORK} returned HTTP ${response.status}; listing unverified`);
      return;
    }
    const published = readHeaderVersion(await response.text());
    if (published === version) {
      log(`ok ${SLEAZY_FORK} (@version ${published})`);
      return;
    }
    warn(
      `warn ${SLEAZY_FORK} serves ${published ?? "<missing>"}, expected ${version}; ` +
        "the listing sync may not have run yet",
    );
  } catch (error) {
    warn(
      `warn could not check ${SLEAZY_FORK}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/**
 * Run the publication checks.
 *
 * Injectable so tests can drive the exact URL set and responses without the network.
 */
export async function verifyRelease(
  fetchImpl: typeof fetch = fetch,
  version?: string,
  warn: (message: string) => void = console.warn,
  log: (message: string) => void = console.log,
): Promise<void> {
  const expected = version ?? (await readPackageJson()).version;
  for (const asset of ASSETS) {
    const localPath = join(ROOT, "assets", asset.name);
    const localFile = Bun.file(localPath);
    require(await localFile.exists(), `assets/${asset.name} is missing; run the tag data update first`);
    const expectedSha = assetSourceSha(
      new Uint8Array(await localFile.arrayBuffer()),
      asset.kind,
      `assets/${asset.name}`,
    );
    require(expectedSha !== "", `assets/${asset.name} header has no source sha`);
    const urls = assetUrls(asset.name);
    for (const [index, url] of urls.entries()) {
      if (index === 0) {
        // Raw GitHub is the authoritative copy: a mismatch or outage here fails verification.
        await checkAsset(fetchImpl, url, asset.kind, expectedSha, log);
      } else {
        // jsDelivr caches @master for hours; a lagging copy warns instead of failing a
        // correct release.
        try {
          await checkAsset(fetchImpl, url, asset.kind, expectedSha, log);
        } catch (error) {
          warn(
            `warn ${url}: ${error instanceof Error ? error.message : String(error)} ` +
              "(CDN copy may lag master; the raw copy above is authoritative)",
          );
        }
      }
    }
  }

  const latest = await fetchImpl(LATEST, { redirect: "follow" });
  require(latest.status ===
    200, `${LATEST} returned HTTP ${latest.status} (is the release published?)`);
  const code = await latest.text();
  const latestVersion = readHeaderVersion(code);
  require(latestVersion ===
    expected, `latest release asset is ${latestVersion ?? "<missing>"}, expected ${expected}`);
  const updateUrl = parseHeader(code)?.get("updateURL")?.[0];
  require(updateUrl ===
    LATEST, `latest release asset advertises @updateURL ${updateUrl ?? "<missing>"}, expected ${LATEST}`);
  log(`ok ${LATEST} (@version ${latestVersion})`);

  await checkListing(fetchImpl, expected, warn, log);
}

async function main(): Promise<void> {
  try {
    await verifyRelease();
    console.log("verify-release: all required publication checks passed");
  } catch (error) {
    console.error(`verify-release: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (import.meta.main) {
  await main();
}
