/**
 * Every source module is named in the architecture map.
 *
 * `docs/ARCHITECTURE.md` is the map a reader (or an agent) uses to find the owner of a concern, and
 * a module that no bullet names is a concern nobody can look up. This gate fails when a module
 * under `src/` is missing from the doc, so adding a module means saying where it belongs.
 *
 * A name counts when the doc writes the stem in backticks (`dom`, `dom.ts`), or the module's path
 * (`src/ui/dom.ts`), which is how the map names a file. A stem that two directories share is
 * satisfied by one mention: the map names concerns, not paths, and `gallery` reads the same in
 * `views/` and `parse/`. Declaration-only files are not modules and are skipped.
 */

import { join } from "node:path";

import { Glob } from "bun";

import { ROOT } from "./root";

const DOC = join(ROOT, "docs", "ARCHITECTURE.md");

/** Whether `doc` names this module: its stem in backticks, or its own path. */
function names(doc: string, module: string): boolean {
  const stem = module.split("/").at(-1) ?? module;
  return (
    doc.includes(`\`${stem}\``) ||
    doc.includes(`\`${stem}.ts\``) ||
    doc.includes(`src/${module}.ts`)
  );
}

const doc = await Bun.file(DOC).text();
const files = await Array.fromAsync(new Glob("src/**/*.ts").scan(ROOT));
const modules = files
  .map((file) => file.slice("src/".length, -".ts".length))
  .filter((module) => !module.endsWith(".d"))
  .sort();
const missing = modules.filter((module) => !names(doc, module));

if (missing.length > 0) {
  console.error(`doc-coverage: ${missing.length} module(s) missing from docs/ARCHITECTURE.md`);
  for (const module of missing) {
    console.error(`  src/${module}.ts`);
  }
  process.exit(1);
}
console.log(`doc-coverage: all ${modules.length} modules are named`);
