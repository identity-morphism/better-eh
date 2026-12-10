/**
 * The userscript header contract, shared by the producer (`build.ts`) and the checker
 * (`check-bundle-header.ts`) so the two cannot drift apart.
 */

import { PROJECT_ISSUES_URL, PROJECT_URL } from "../src/project";

export const USERSCRIPT_NAME = "Better EH";
export const HEADER_AUTHOR = "identity-morphism";
export const USERSCRIPT_ICON =
  "https://raw.githubusercontent.com/identity-morphism/better-eh/master/assets/icon.svg";
export const USERSCRIPT_FILE = "better-eh.user.js";
export const USERSCRIPT_URL = `${PROJECT_URL}/releases/latest/download/${USERSCRIPT_FILE}`;

/** Metadata whose value must appear at least once. */
export const HEADER_REQUIRED_VALUES: ReadonlyArray<readonly [string, string]> = [
  ["name", USERSCRIPT_NAME],
  ["namespace", PROJECT_URL],
  ["homepageURL", PROJECT_URL],
  ["supportURL", PROJECT_ISSUES_URL],
  ["updateURL", USERSCRIPT_URL],
  ["downloadURL", USERSCRIPT_URL],
  ["run-at", "document-start"],
  ["license", "MIT"],
  ["author", HEADER_AUTHOR],
  ["icon", USERSCRIPT_ICON],
];

export const HEADER_MATCHES = ["https://e-hentai.org/*", "https://exhentai.org/*"] as const;

export const HEADER_GRANTS = [
  "GM_addStyle",
  "GM_getValue",
  "GM_setValue",
  "GM_registerMenuCommand",
  "GM_addValueChangeListener",
] as const;

/** The manifest fields the header is built from. */
export interface HeaderManifest {
  version: string;
  description: string;
  localizedNames?: Readonly<Record<string, string>>;
  localizedDescriptions?: Readonly<Record<string, string>>;
}

/** The userscript metadata block for one manifest. */
export function makeHeader(pkg: HeaderManifest): string {
  const localizedDescriptions = Object.entries(pkg.localizedDescriptions ?? {});
  const localizedNames = Object.entries(pkg.localizedNames ?? {});
  return `${[
    "// ==UserScript==",
    `// @name         ${USERSCRIPT_NAME}`,
    ...localizedNames.map(([locale, name]) => `// @name:${locale}  ${name}`),
    `// @namespace    ${PROJECT_URL}`,
    `// @version      ${pkg.version}`,
    `// @description  ${pkg.description}`,
    ...localizedDescriptions.map(
      ([locale, description]) => `// @description:${locale}  ${description}`,
    ),
    `// @author       ${HEADER_AUTHOR}`,
    `// @homepageURL  ${PROJECT_URL}`,
    `// @supportURL   ${PROJECT_ISSUES_URL}`,
    `// @icon         ${USERSCRIPT_ICON}`,
    `// @updateURL    ${USERSCRIPT_URL}`,
    `// @downloadURL  ${USERSCRIPT_URL}`,
    ...HEADER_MATCHES.map((pattern) => `// @match        ${pattern}`),
    "// @noframes",
    ...HEADER_GRANTS.map((grant) => `// @grant        ${grant}`),
    "// @run-at       document-start",
    "// @license      MIT",
    "// ==/UserScript==",
  ].join("\n")}\n\n`;
}

const HEADER_START = "// ==UserScript==";
const HEADER_END = "// ==/UserScript==";
const META_LINE = /^\/\/\s*@([A-Za-z-]+(?::[A-Za-z0-9-]+)?)(?:\s+(.*?))?\s*$/u;

/** One userscript metadata block: each key mapped to its values, in order. */
export type HeaderMeta = ReadonlyMap<string, readonly string[]>;

/** Split the userscript block into its metadata values; null when the block is missing. */
export function parseHeader(source: string): HeaderMeta | null {
  const normalized = source.replaceAll("\r\n", "\n");
  if (!normalized.startsWith(`${HEADER_START}\n`)) {
    return null;
  }
  const end = normalized.indexOf(HEADER_END);
  if (end === -1) {
    return null;
  }
  const meta = new Map<string, string[]>();
  for (const line of normalized.slice(0, end).split("\n")) {
    const match = META_LINE.exec(line);
    const key = match?.[1];
    if (key === undefined) {
      continue;
    }
    const value = match?.[2] ?? "";
    meta.set(key, [...(meta.get(key) ?? []), value]);
  }
  return meta;
}
