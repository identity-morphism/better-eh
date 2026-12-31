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
 * The embedded vocabulary is data that grows with its tag selection, so it has a ceiling of its
 * own. Growth in the selection itself also trips `check:generated`'s tag count in review.
 */
const VOCABULARY = join(ROOT, "src", "tags", "core-vocabulary.ts");
const VOCABULARY_LIMIT_KIB = 56;

const vocabularyBytes = Bun.file(VOCABULARY).size;
const share = (vocabularyBytes / source.byteLength) * 100;
console.log(
  `bundle-size: embedded vocabulary ${vocabularyBytes} bytes (${share.toFixed(1)}% of raw)`,
);
const vocabularyBreached = vocabularyBytes > VOCABULARY_LIMIT_KIB * KIB;
if (vocabularyBreached) {
  console.error(
    `bundle-size: embedded vocabulary exceeds its ${VOCABULARY_LIMIT_KIB} KiB ceiling ` +
      `(${kib(vocabularyBytes)})`,
  );
}

const breached = measurements.filter((measurement) => measurement.bytes > measurement.limitBytes);
if (breached.length > 0 || vocabularyBreached) {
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
