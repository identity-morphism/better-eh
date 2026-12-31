/**
 * Regenerate `scripts/app-css-baseline.txt` from the compiled app sheet.
 *
 * `check:size` names the rules a change added by diffing the sheet against this file, so a
 * deliberate CSS change regenerates it in the same commit. Run after `bun run build`.
 */

import { join } from "node:path";

import { rulePreludes } from "./css-rules";
import { ROOT } from "./root";

const SHEET = join(ROOT, ".cache", "app.css");
const BASELINE = join(ROOT, "scripts", "app-css-baseline.txt");

const sheet = Bun.file(SHEET);
if (!(await sheet.exists())) {
  console.error(`css-baseline: ${SHEET} is missing; run \`bun run build\` first`);
  process.exit(1);
}

const preludes = rulePreludes(await sheet.text());
await Bun.write(BASELINE, `${preludes.join("\n")}\n`);
console.log(`css-baseline: wrote ${preludes.length} rule preludes to ${BASELINE}`);
