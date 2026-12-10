/**
 * Release bundle header contract.
 *
 * CI runs this after `bun run build`. A userscript manager reads only the metadata block, so a
 * build that drops a match, a grant or the update URLs installs a bundle that never updates or
 * cannot reach its own storage. The version must also match `package.json`, which the release
 * workflow assumes when it compares the tag, the package and the published header.
 */

import { join } from "node:path";

import {
  HEADER_GRANTS,
  HEADER_MATCHES,
  HEADER_REQUIRED_VALUES,
  parseHeader,
  USERSCRIPT_FILE,
} from "./bundle-header";
import type { HeaderMeta } from "./bundle-header";
import { readPackageJson, ROOT } from "./root";

const BUNDLE = join(ROOT, "dist", USERSCRIPT_FILE);
function hasValue(meta: HeaderMeta, key: string, value: string): boolean {
  return meta.get(key)?.includes(value) === true;
}

const pkg = await readPackageJson();
const header = parseHeader(await Bun.file(BUNDLE).text());
if (header === null) {
  console.error(`bundle-header: ${BUNDLE} has no userscript metadata block`);
  process.exit(1);
}

const failures: string[] = [];
if (!hasValue(header, "description", pkg.description)) {
  failures.push(`@description must be ${pkg.description}`);
}
if (!hasValue(header, "version", pkg.version)) {
  failures.push(`@version must be ${pkg.version}`);
}
for (const [key, value] of HEADER_REQUIRED_VALUES) {
  if (!hasValue(header, key, value)) {
    failures.push(`@${key} must be ${value}`);
  }
}
for (const [locale, name] of Object.entries(pkg.localizedNames ?? {})) {
  if (!hasValue(header, `name:${locale}`, name)) {
    failures.push(`@name:${locale} must be ${name}`);
  }
}
for (const [locale, description] of Object.entries(pkg.localizedDescriptions ?? {})) {
  if (!hasValue(header, `description:${locale}`, description)) {
    failures.push(`@description:${locale} must be ${description}`);
  }
}
for (const pattern of HEADER_MATCHES) {
  if (!hasValue(header, "match", pattern)) {
    failures.push(`@match must include ${pattern}`);
  }
}
for (const grant of HEADER_GRANTS) {
  if (!hasValue(header, "grant", grant)) {
    failures.push(`@grant must include ${grant}`);
  }
}
if (!header.has("noframes")) {
  failures.push("@noframes is missing");
}

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`bundle-header: ${failure}`);
  }
  process.exit(1);
}
console.log(
  `bundle-header: v${pkg.version}, ${HEADER_MATCHES.length} matches, ` +
    `${HEADER_GRANTS.length} grants, update URLs ok`,
);
