/**
 * Plain-text codecs for the repository tag assets.
 *
 * Both assets ship gzipped (`*.txt.gz`, gzip level 9): the header line names the format and the
 * build, and the body stays readable with a text editor. The index body is one `[namespace]`
 * section per namespace with sorted keys, one per line. The counts body is `ns<TAB>key<TAB>count`
 * lines sorted by namespace then key, keyed by the same identity the runtime joins on
 * (`tagIdentity`), so two namespaces carrying the same key carry their own counts.
 *
 * `source=` is the first 12 hex characters of the SHA-256 of the uncompressed body (everything
 * after the header line). Callers in Node/Bun supply the hash; this module stays free of Node and
 * DOM dependencies so the userscript bundle can decode with it.
 */

import { compareStrings } from "../guards";
import { tagIdentity } from "./model";
import { cleanTagKeys } from "./vocabulary";

/** A malformed tag asset. Mirror fetching catches this per mirror, like a network failure. */
export class TagCodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TagCodecError";
  }
}

/** Parsed `built=` / `source=` header tokens. `builtMs` is 0 when `built=` is missing or invalid. */
export interface CodecHeader {
  readonly builtAt: string;
  readonly builtMs: number;
  readonly sourceSha: string;
}

/** Popularity keyed by tag identity (`namespace\0folded key`), plus its largest count. */
export interface TagCounts {
  readonly counts: ReadonlyMap<string, number>;
  readonly max: number;
}

export interface DecodedVocabulary {
  readonly groups: ReadonlyMap<string, readonly string[]>;
  readonly header: CodecHeader;
}

export interface DecodedCounts {
  readonly snapshot: TagCounts;
  readonly header: CodecHeader;
}

/** First 12 hex characters of the SHA-256 of a body; supplied by Node/Bun callers. */
export type BodySha12 = (body: string) => string;

export interface EncodeOptions {
  /** ISO build time written to the header; empty when omitted. */
  readonly builtAt?: string;
  readonly sha12: BodySha12;
}

const INDEX_PREFIX = "#better-eh-tag-index 1";
const COUNTS_PREFIX = "#better-eh-tag-counts 1";

/** Parse one header line for `prefix`; throws {@link TagCodecError} on a foreign line. */
function parseCodecHeader(line: string, prefix: string): CodecHeader {
  if (line !== prefix && !line.startsWith(`${prefix} `)) {
    throw new TagCodecError(`expected a ${prefix} header`);
  }
  let builtAt = "";
  let sourceSha = "";
  for (const token of line.slice(prefix.length).split(" ")) {
    if (token.startsWith("built=")) {
      builtAt = token.slice("built=".length);
    } else if (token.startsWith("source=")) {
      sourceSha = token.slice("source=".length);
    }
  }
  const parsed = Date.parse(builtAt);
  return { builtAt, builtMs: Number.isFinite(parsed) ? parsed : 0, sourceSha };
}

/** The header of a whole asset text, for callers that only compare provenance. */
export function tagAssetHeader(text: string, kind: "index" | "counts"): CodecHeader {
  const firstLine = text.split("\n", 1)[0] ?? "";
  return parseCodecHeader(
    firstLine.replace(/\r$/u, ""),
    kind === "index" ? INDEX_PREFIX : COUNTS_PREFIX,
  );
}

function headerLine(prefix: string, builtAt: string, body: string, sha12: BodySha12): string {
  return `${prefix} built=${builtAt} source=${sha12(body)}`;
}

function bodyLines(text: string, prefix: string): { header: CodecHeader; lines: string[] } {
  const rawLines = text.split("\n");
  const first = (rawLines[0] ?? "").replace(/\r$/u, "");
  const header = parseCodecHeader(first, prefix);
  const lines = rawLines.slice(1).map((line) => line.replace(/\r$/u, ""));
  // One trailing newline ends the body; further blank lines are structural errors caught below.
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return { header, lines };
}

/** Encode namespace → keys as sorted `[ns]` sections under an index header. */
export function encodeTagVocabularyText(
  groups: ReadonlyMap<string, readonly string[]>,
  options: EncodeOptions,
): string {
  const names = [...groups.keys()].sort(compareStrings);
  if (names.length === 0) {
    throw new TagCodecError("No namespaces to encode");
  }
  const body: string[] = [];
  for (const namespace of names) {
    if (namespace === "" || /[\s[\]]/u.test(namespace)) {
      throw new TagCodecError(`Invalid namespace id: ${namespace}`);
    }
    const keys = cleanTagKeys(groups.get(namespace) ?? []).sort(compareStrings);
    if (keys.length === 0) {
      throw new TagCodecError(`Namespace has no keys: ${namespace}`);
    }
    body.push(`[${namespace}]`);
    for (const key of keys) {
      if (/[\n\r]/u.test(key) || /^\[.*\]$/u.test(key)) {
        throw new TagCodecError(`Key cannot be stored one per line: ${key}`);
      }
      body.push(key);
    }
  }
  const text = `${body.join("\n")}\n`;
  return `${headerLine(INDEX_PREFIX, options.builtAt ?? "", text, options.sha12)}\n${text}`;
}

/** Decode an index text; throws {@link TagCodecError} on any malformed line. */
export function decodeTagVocabularyText(text: string): DecodedVocabulary {
  const { header, lines } = bodyLines(text, INDEX_PREFIX);
  const groups = new Map<string, string[]>();
  let current: string[] | null = null;

  for (const line of lines) {
    if (line.startsWith("[") && line.endsWith("]") && line.length > 2) {
      const namespace = line.slice(1, -1);
      if (/[\s[\]]/u.test(namespace) || groups.has(namespace)) {
        throw new TagCodecError(`Invalid or duplicate namespace section: ${line}`);
      }
      current = [];
      groups.set(namespace, current);
      continue;
    }
    if (current === null) {
      throw new TagCodecError("Tag index body starts before any namespace section");
    }
    if (line === "") {
      throw new TagCodecError("Blank line inside a namespace section");
    }
    current.push(line);
  }

  if (groups.size === 0) {
    throw new TagCodecError("Tag index has no namespaces");
  }
  const cleaned = new Map<string, readonly string[]>();
  for (const [namespace, keys] of groups) {
    const values = cleanTagKeys(keys);
    if (values.length === 0) {
      throw new TagCodecError(`Namespace has no keys: ${namespace}`);
    }
    cleaned.set(namespace, values);
  }
  return { groups: cleaned, header };
}

/** Encode identity → count lines sorted by namespace then key, under a counts header. */
export function encodeTagCountsText(
  counts: ReadonlyMap<string, number>,
  options: EncodeOptions,
): string {
  const rows: Array<[string, string, number]> = [];
  for (const [identity, count] of counts) {
    const separator = identity.indexOf("\u0000");
    if (separator <= 0 || separator === identity.length - 1) {
      throw new TagCodecError(`Count key is not a tag identity: ${JSON.stringify(identity)}`);
    }
    if (!Number.isFinite(count) || count < 0) {
      throw new TagCodecError(`Invalid count for ${JSON.stringify(identity)}: ${count}`);
    }
    rows.push([identity.slice(0, separator), identity.slice(separator + 1), count]);
  }
  if (rows.length === 0) {
    throw new TagCodecError("No tag counts to encode");
  }
  rows.sort((a, b) => compareStrings(a[0], b[0]) || compareStrings(a[1], b[1]));
  for (const [namespace, key] of rows) {
    if (/[\t\n\r]/u.test(namespace) || /[\t\n\r]/u.test(key)) {
      throw new TagCodecError(`Count line cannot hold namespace ${namespace} key ${key}`);
    }
  }
  const text = `${rows.map(([ns, key, count]) => `${ns}\t${key}\t${count}`).join("\n")}\n`;
  return `${headerLine(COUNTS_PREFIX, options.builtAt ?? "", text, options.sha12)}\n${text}`;
}

/** Decode a counts text; duplicate identities keep the larger count. */
export function decodeTagCountsText(text: string): DecodedCounts {
  const { header, lines } = bodyLines(text, COUNTS_PREFIX);
  const counts = new Map<string, number>();
  let max = 0;

  for (const line of lines) {
    const parts = line.split("\t");
    const [namespace, key, rawCount] = parts;
    if (
      parts.length !== 3 ||
      namespace === "" ||
      namespace === undefined ||
      key === "" ||
      key === undefined
    ) {
      throw new TagCodecError(`Malformed tag count line: ${JSON.stringify(line)}`);
    }
    const count = Number(rawCount);
    if (!Number.isFinite(count) || count < 0) {
      throw new TagCodecError(`Malformed tag count value: ${JSON.stringify(line)}`);
    }
    const identity = tagIdentity(namespace, key);
    if (count > (counts.get(identity) ?? -1)) {
      counts.set(identity, count);
    }
    if (count > max) {
      max = count;
    }
  }

  if (counts.size === 0) {
    throw new TagCodecError("Tag counts are empty");
  }
  return { snapshot: { counts, max }, header };
}

/** Decompressed ceiling for one asset: the real index expands to roughly a megabyte of text. */
const MAX_DECOMPRESSED_BYTES = 8 * 1024 * 1024;

/**
 * Gunzip an asset body to text. Present in Bun and every evergreen browser.
 *
 * The compressed cap in `mirror.ts` does not bound expansion, so the decompressed stream is capped
 * here too: a hostile or broken mirror cannot OOM the tab with a gzip bomb that still structurally
 * decodes. Exceeding the cap throws, and `fetchAsset` skips that mirror.
 */
export async function gunzipText(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MAX_DECOMPRESSED_BYTES) {
      await reader.cancel();
      throw new Error(`gunzipped asset exceeds ${MAX_DECOMPRESSED_BYTES} bytes`);
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(buffer);
}
