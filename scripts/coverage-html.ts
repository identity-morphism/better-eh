/**
 * Browsable HTML view of the coverage report.
 *
 * Bun only emits `text` and `lcov`, so this renders the `lcov.info` written by `bun run
 * test:coverage` into self-contained pages under `.cache/coverage/html`. The overall summary and
 * the `src/` line ratio (the floor in {@link ./check-coverage.ts}) are printed too.
 */

import { mkdirSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const ROOT = join(import.meta.dir, "..");
const LCOV = join(ROOT, ".cache", "coverage", "lcov.info");
const OUT = join(ROOT, ".cache", "coverage", "html");

interface FileCoverage {
  path: string;
  lines: Map<number, number>;
  found: number;
  hit: number;
  fnFound: number;
  fnHit: number;
  source: string | null;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return char;
    }
  });
}

function percent(hit: number, found: number): string {
  return found === 0 ? "—" : `${((hit / found) * 100).toFixed(2)}%`;
}

function parseLcov(text: string): Map<string, FileCoverage> {
  const files = new Map<string, FileCoverage>();
  for (const block of text.split("end_of_record")) {
    let path: string | undefined;
    const lines = new Map<number, number>();
    let found = 0;
    let hit = 0;
    let fnFound = 0;
    let fnHit = 0;
    for (const line of block.split("\n")) {
      if (line.startsWith("SF:")) {
        path = line.slice(3).trim();
      } else if (line.startsWith("DA:")) {
        const [number, hits] = line.slice(3).split(",");
        lines.set(Number(number), Number(hits));
      } else if (line.startsWith("LF:")) {
        found = Number(line.slice(3));
      } else if (line.startsWith("LH:")) {
        hit = Number(line.slice(3));
      } else if (line.startsWith("FNF:")) {
        fnFound = Number(line.slice(4));
      } else if (line.startsWith("FNH:")) {
        fnHit = Number(line.slice(4));
      }
    }
    if (path === undefined || lines.size === 0) {
      continue;
    }
    const relativePath = relative(ROOT, resolve(ROOT, path));
    const normalized = relativePath.split(sep).join("/");
    if (normalized.startsWith("..") || normalized.startsWith("node_modules/")) {
      continue;
    }
    const existing = files.get(normalized);
    if (existing === undefined) {
      files.set(normalized, { path: normalized, lines, found, hit, fnFound, fnHit, source: null });
      continue;
    }
    for (const [number, hits] of lines) {
      existing.lines.set(number, (existing.lines.get(number) ?? 0) + hits);
    }
    existing.found += found;
    existing.hit += hit;
    existing.fnFound += fnFound;
    existing.fnHit += fnHit;
  }
  return files;
}

const STYLE = `
:root {
  color-scheme: light dark;
  --fg: #1f2328;
  --muted: #656d76;
  --bg: #ffffff;
  --border: #d0d7de;
  --hit: #1a7f37;
  --miss: #cf222e;
  --bar: #d0d7de;
}
@media (prefers-color-scheme: dark) {
  :root {
    --fg: #e6edf3;
    --muted: #8b949e;
    --bg: #0d1117;
    --border: #30363d;
    --hit: #3fb950;
    --miss: #f85149;
    --bar: #30363d;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 2rem;
  background: var(--bg);
  color: var(--fg);
  font: 14px/1.5 ui-sans-serif, system-ui, sans-serif;
}
h1 { font-size: 1.4rem; margin: 0 0 0.5rem; word-break: break-all; }
p { margin: 0.25rem 0; color: var(--muted); }
a { color: inherit; }
table { border-collapse: collapse; width: 100%; margin-top: 1.5rem; }
th, td { text-align: left; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--border); }
th { font-weight: 600; color: var(--muted); font-size: 0.85rem; }
.num, .pct { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.bar { display: inline-block; width: 64px; height: 6px; background: var(--bar); border-radius: 3px; margin-right: 0.5rem; vertical-align: middle; overflow: hidden; }
.bar span { display: block; height: 100%; background: var(--hit); }
.lines { margin-top: 1.5rem; border-top: 1px solid var(--border); font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; }
.line { display: flex; min-height: 1.45em; }
.line .no { width: 4.5em; flex: none; padding-right: 1em; text-align: right; color: var(--muted); user-select: none; }
.line .hits { width: 4em; flex: none; padding-right: 1em; text-align: right; color: var(--muted); user-select: none; }
.line .code { white-space: pre; }
.line.miss { background: color-mix(in srgb, var(--miss) 14%, transparent); }
.line.hit .hits { color: var(--hit); }
.line.miss .hits { color: var(--miss); font-weight: 600; }
`;

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>`;
}

function summary(
  files: FileCoverage[],
  prefix?: string,
): { hit: number; found: number; fnHit: number; fnFound: number } {
  let hit = 0;
  let found = 0;
  let fnHit = 0;
  let fnFound = 0;
  for (const file of files) {
    if (prefix !== undefined && !file.path.startsWith(prefix)) {
      continue;
    }
    hit += file.hit;
    found += file.found;
    fnHit += file.fnHit;
    fnFound += file.fnFound;
  }
  return { hit, found, fnHit, fnFound };
}

const lcov = Bun.file(LCOV);
if (!(await lcov.exists())) {
  console.error(`coverage-html: ${LCOV} is missing; run \`bun run test:coverage\` first`);
  process.exit(1);
}

const files = [...parseLcov(await lcov.text()).values()].sort((a, b) =>
  a.path.localeCompare(b.path),
);
if (files.length === 0) {
  console.error("coverage-html: the report holds no file records");
  process.exit(1);
}

await Promise.all(
  files.map(async (file) => {
    file.source = await Bun.file(join(ROOT, file.path))
      .text()
      .catch(() => null);
  }),
);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const overall = summary(files);
const sourceOnly = summary(files, "src/");
const indexRows = files
  .map((file) => {
    const linePercent = file.found === 0 ? 100 : (file.hit / file.found) * 100;
    const uncovered = file.found - file.hit;
    return `<tr>
<td><a href="${encodeURI(file.path)}.html">${escapeHtml(file.path)}</a></td>
<td class="pct"><span class="bar"><span style="width:${linePercent.toFixed(1)}%"></span></span>${percent(file.hit, file.found)}</td>
<td class="pct">${percent(file.fnHit, file.fnFound)}</td>
<td class="num">${uncovered}</td>
</tr>`;
  })
  .join("\n");

const index = page(
  "Coverage report",
  `<h1>Coverage report</h1>
<p>Lines ${percent(overall.hit, overall.found)} (${overall.hit}/${overall.found}) · Functions ${percent(overall.fnHit, overall.fnFound)} (${overall.fnHit}/${overall.fnFound}) · ${files.length} files</p>
<p>src/ lines ${percent(sourceOnly.hit, sourceOnly.found)} (${sourceOnly.hit}/${sourceOnly.found})</p>
<table>
<thead><tr><th>File</th><th class="pct">Lines</th><th class="pct">Functions</th><th class="num">Uncovered</th></tr></thead>
<tbody>
${indexRows}
</tbody>
</table>`,
);

for (const file of files) {
  const outFile = join(OUT, `${file.path}.html`);
  mkdirSync(dirname(outFile), { recursive: true });
  const back = relative(dirname(outFile), join(OUT, "index.html")).split(sep).join("/");
  const source = file.source;
  const body =
    source === null
      ? `<p>Source for ${escapeHtml(file.path)} was not found.</p>`
      : source
          .split("\n")
          .map((text, lineIndex) => {
            const lineNumber = lineIndex + 1;
            const hits = file.lines.get(lineNumber);
            const state = hits === undefined ? "neutral" : hits === 0 ? "miss" : "hit";
            return `<div class="line ${state}"><span class="no">${lineNumber}</span><span class="hits">${hits ?? ""}</span><span class="code">${escapeHtml(text)}</span></div>`;
          })
          .join("\n");
  const pageHtml = page(
    file.path,
    `<p><a href="${encodeURI(back)}">← all files</a></p>
<h1>${escapeHtml(file.path)}</h1>
<p>Lines ${percent(file.hit, file.found)} (${file.hit}/${file.found}) · Functions ${percent(file.fnHit, file.fnFound)} (${file.fnHit}/${file.fnFound})</p>
<div class="lines">
${body}
</div>`,
  );
  await Bun.write(outFile, pageHtml);
}

await Bun.write(join(OUT, "index.html"), index);

console.log(
  `coverage-html: ${join(OUT, "index.html")} · src/ ${percent(sourceOnly.hit, sourceOnly.found)} ` +
    `lines (${sourceOnly.hit}/${sourceOnly.found})`,
);
