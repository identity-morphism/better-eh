/**
 * Release size budget for the built userscript.
 *
 * CI runs this after `bun run build`. The raw limit keeps the bundle a sane size in the repository
 * and in reviews; the gzip limit tracks what a userscript manager actually downloads on install and
 * update. Both are hard ceilings: a breach fails the build with the measured sizes.
 */

import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { USERSCRIPT_FILE } from "./bundle-header";
import { ROOT } from "./root";
const BUNDLE = join(ROOT, "dist", USERSCRIPT_FILE);
const RAW_LIMIT_KIB = 1024;
const GZIP_LIMIT_KIB = 256;
const KIB = 1024;

interface Measurement {
  label: "raw" | "gzip";
  bytes: number;
  limitBytes: number;
  limitKib: number;
}

function kib(bytes: number): string {
  return `${(bytes / KIB).toFixed(1)} KiB`;
}

const file = Bun.file(BUNDLE);
if (!(await file.exists())) {
  console.error(`bundle-size: ${BUNDLE} is missing; run \`bun run build\` first`);
  process.exit(1);
}

const source = new Uint8Array(await file.arrayBuffer());

const measurements: Measurement[] = [
  {
    label: "raw",
    bytes: source.byteLength,
    limitBytes: RAW_LIMIT_KIB * KIB,
    limitKib: RAW_LIMIT_KIB,
  },
  {
    label: "gzip",
    bytes: gzipSync(source).byteLength,
    limitBytes: GZIP_LIMIT_KIB * KIB,
    limitKib: GZIP_LIMIT_KIB,
  },
];

for (const measurement of measurements) {
  console.log(
    `bundle-size: ${measurement.label} ${measurement.bytes} bytes (${kib(measurement.bytes)}) ` +
      `of ${measurement.limitKib} KiB limit`,
  );
}

/**
 * The embedded parts a feature is most likely to grow. Their source sizes are not additive (the
 * bundler minifies nothing, but the payload is encoded), yet the share makes a regression visible.
 */
const PARTS = [
  { label: "compiled app css", path: join(ROOT, ".cache", "app.css"), limitKib: 140 },
  // Raised 25 → 27 KiB for the thumbnail rail (25,164 → 25,531 bytes left 69 B of
  // headroom); the decision and rationale live in docs/ARCHITECTURE.md.
  { label: "viewer css", path: join(ROOT, "src", "style.css"), limitKib: 27 },
  {
    label: "embedded vocabulary",
    path: join(ROOT, "src", "tags", "core-vocabulary.ts"),
    // The core is plain text at a 1,571-tag selection. Growth in the selection itself trips
    // `check:generated`'s tag count in review.
    limitKib: 56,
  },
] as const;

const partBreaches: string[] = [];
for (const part of PARTS) {
  const partFile = Bun.file(part.path);
  if (!(await partFile.exists())) {
    continue;
  }
  const share = (partFile.size / source.byteLength) * 100;
  console.log(`bundle-size: ${part.label} ${partFile.size} bytes (${share.toFixed(1)}% of raw)`);
  // A part ceiling catches one surface eating the global headroom silently.
  if (partFile.size > part.limitKib * KIB) {
    partBreaches.push(
      `bundle-size: ${part.label} exceeds its ${part.limitKib} KiB ceiling (${kib(partFile.size)})`,
    );
  }
}

for (const breach of partBreaches) {
  console.error(breach);
}

const breached = measurements.filter((measurement) => measurement.bytes > measurement.limitBytes);
if (breached.length > 0 || partBreaches.length > 0) {
  for (const measurement of breached) {
    const over = measurement.bytes - measurement.limitBytes;
    console.error(
      `bundle-size: ${measurement.label} exceeds the ${measurement.limitKib} KiB limit by ` +
        `${over} bytes (${kib(over)})`,
    );
  }
  process.exit(1);
}

console.log("bundle-size: within budget");
