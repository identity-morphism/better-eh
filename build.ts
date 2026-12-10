import { mkdirSync, watch } from "node:fs";
import { join } from "node:path";

import { makeHeader, USERSCRIPT_FILE } from "./scripts/bundle-header";
import { readPackageJson, ROOT, spawnSync } from "./scripts/root";

function buildTailwind(): void {
  mkdirSync(join(ROOT, ".cache"), { recursive: true });
  // Sleazy Fork rejects minified scripts; keep the generated CSS readable as well as the JS.
  const result = spawnSync([
    join(ROOT, "node_modules/.bin/tailwindcss"),
    "-i",
    join(ROOT, "src/tailwind.css"),
    "-o",
    join(ROOT, ".cache/app.css"),
  ]);

  if (result.exitCode !== 0) {
    console.error(result.stderr);
    process.exit(1);
  }
  console.log(
    `[${new Date().toLocaleTimeString()}] Tailwind: ${Bun.file(join(ROOT, ".cache/app.css")).size} bytes`,
  );
}

/**
 * The bundle is published exactly as Bun prints it.
 *
 * Sleazy Fork requires unminified output, and Bun's printer already keeps names and statement
 * breaks, so a formatter pass would only re-wrap lines: measured at ~11% more lines and ~9 KB for
 * this script. Skipping it also drops a subprocess and any drift between Bun's formatter versions.
 */
async function build(): Promise<void> {
  const header = makeHeader(await readPackageJson());
  buildTailwind();
  const result = await Bun.build({
    entrypoints: [join(ROOT, "src/main.ts")],
    outdir: join(ROOT, "dist"),
    naming: USERSCRIPT_FILE,
    minify: false,
    target: "browser",
    // Scope the bundle: top-level declarations would otherwise land on `window`,
    // where they leak into (and collide with) the page's own globals.
    format: "iife",
  });

  if (!result.success) {
    console.error("Build failed", result.logs);
    process.exit(1);
  }

  const bundlePath = join(ROOT, "dist", USERSCRIPT_FILE);
  const output = result.outputs[0];
  if (!output) {
    throw new Error("Bun.build produced no output");
  }
  if (!output.path.endsWith(USERSCRIPT_FILE)) {
    throw new Error(`Bun.build output ${output.path} does not end with ${USERSCRIPT_FILE}`);
  }
  const code = await output.text();
  const lines = code.split("\n").length;
  console.log(`[${new Date().toLocaleTimeString()}] Bundled: ${code.length} bytes, ${lines} lines`);

  await Bun.write(bundlePath, header + code);
  console.log(`[${new Date().toLocaleTimeString()}] Build complete.`);
}

const args = process.argv.slice(2);
const shouldWatch = args.includes("--watch");
const shouldServe = args.includes("--serve");

/** Dev-server port from `--port <n>`, `--port=<n>`, `PORT=<n>`, else 8080. */
function resolvePort(): number {
  const flag = args.find((arg) => arg === "--port" || arg.startsWith("--port="));
  if (flag !== undefined) {
    const raw = flag.includes("=") ? flag.slice("--port=".length) : args[args.indexOf(flag) + 1];
    const port = Number(raw);
    if (!Number.isInteger(port) || port <= 0 || port >= 65_536) {
      throw new Error(`Invalid --port value: ${raw ?? "(missing)"}`);
    }
    return port;
  }
  const port = Number(process.env.PORT);
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : 8080;
}

await build();

if (shouldWatch) {
  console.log("Watching for changes in src/...");
  let buildTimeout: ReturnType<typeof setTimeout> | undefined;
  let building = false;
  let rebuildPending = false;
  const runBuild = async (): Promise<void> => {
    if (building) {
      rebuildPending = true;
      return;
    }
    building = true;
    try {
      await build();
    } finally {
      building = false;
      if (rebuildPending) {
        rebuildPending = false;
        void runBuild();
      }
    }
  };
  watch(join(ROOT, "src"), { recursive: true }, (_event, filename) => {
    if (!filename) {
      return;
    }
    clearTimeout(buildTimeout);
    buildTimeout = setTimeout(() => {
      console.log(`[${new Date().toLocaleTimeString()}] Change: ${filename}`);
      void runBuild();
    }, 150);
  });
}

if (shouldServe) {
  let port: number;
  try {
    port = resolvePort();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  try {
    Bun.serve({
      port,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === `/${USERSCRIPT_FILE}`) {
          return new Response(Bun.file(join(ROOT, "dist", USERSCRIPT_FILE)), {
            headers: {
              "Content-Type": "application/javascript",
              "Access-Control-Allow-Origin": "*",
              // Violentmonkey re-fetches this URL every ~500ms while tracking edits.
              "Cache-Control": "no-store",
            },
          });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
  } catch (error) {
    console.error(
      `Cannot serve on port ${port}: ${(error as Error).message}\n` +
        `Use --port <n> or PORT=<n> to pick another port.`,
    );
    process.exit(1);
  }
  console.log(`Server running at http://localhost:${port}/${USERSCRIPT_FILE}`);
}
