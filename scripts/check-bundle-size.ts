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
import { addedPreludes } from "./css-rules";
import { ROOT } from "./root";
const BUNDLE = join(ROOT, "dist", USERSCRIPT_FILE);
const CSS_BASELINE = join(ROOT, "scripts", "app-css-baseline.txt");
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
  { label: "compiled app css", path: join(ROOT, ".cache", "app.css"), limitKib: 148 },
  // Viewer sheet ceiling: 27 KiB. See docs/ARCHITECTURE.md for the size budgets.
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
/** Culprit lines that explain a breached CSS ceiling; empty unless one is breached. */
const partDetails: string[] = [];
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
    if (part.label === "compiled app css") {
      // Diff the rule preludes against the committed baseline: that names what the change added,
      // however small each rule is, which a "biggest rules" ranking would walk straight past.
      const baselineFile = Bun.file(CSS_BASELINE);
      if (await baselineFile.exists()) {
        const baseline = (await baselineFile.text()).split("\n");
        const added = addedPreludes(await partFile.text(), baseline);
        partDetails.push(
          `bundle-size: ${part.label} carries ${added.length} rule(s) the baseline lacks:`,
        );
        for (const prelude of added.slice(0, 12)) {
          partDetails.push(`bundle-size:   ${prelude.slice(0, 96)}`);
        }
        if (added.length > 12) {
          partDetails.push(`bundle-size:   … ${added.length - 12} more`);
        }
        partDetails.push(
          "bundle-size: intended? run `bun run update:css-baseline`; a stray word in a comment emits one",
        );
      }
    }
  }
}

for (const breach of [...partBreaches, ...partDetails]) {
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
