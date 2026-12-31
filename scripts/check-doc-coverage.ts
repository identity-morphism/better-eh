/**
 * Every source module is named in the architecture map.
 *
 * `docs/ARCHITECTURE.md` is the map a reader (or an agent) uses to find the owner of a concern, and
 * a module that no bullet names is a concern nobody can look up. This gate fails when a file under
 * `src/` is missing from the doc, so adding a module means saying where it belongs.
 */

import { join } from "node:path";

import { Glob } from "bun";

import { ROOT } from "./root";

const DOC = join(ROOT, "docs", "ARCHITECTURE.md");

/** Whether `doc` names `stem` as a whole word, so `image` cannot be satisfied by `images`. */
function names(doc: string, stem: string): boolean {
  return new RegExp(`(^|[^a-z0-9-])${stem}([^a-z0-9-]|$)`).test(doc);
}

const doc = await Bun.file(DOC).text();
const files = await Array.fromAsync(new Glob("src/**/*.ts").scan(ROOT));
const modules = files.map((file) => file.slice("src/".length, -".ts".length)).sort();
const missing = modules.filter((stem) => !names(doc, stem.split("/").at(-1) ?? stem));

if (missing.length > 0) {
  console.error(`doc-coverage: ${missing.length} module(s) missing from docs/ARCHITECTURE.md`);
  for (const stem of missing) {
    console.error(`  src/${stem}.ts`);
  }
  process.exit(1);
}
console.log(`doc-coverage: all ${modules.length} modules are named`);
