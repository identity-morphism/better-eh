/** Shared script plumbing: the repo root, the package manifest, and one spawn shape. */

import { join } from "node:path";

/** Repository root, one level above `scripts/`. */
export const ROOT = join(import.meta.dir, "..");

/** The manifest fields the check and release scripts read. */
export interface PackageJson {
  version: string;
  description: string;
  localizedDescriptions?: Readonly<Record<string, string>>;
  localizedNames?: Readonly<Record<string, string>>;
}

/** Read and type the repo's `package.json`. */
export async function readPackageJson(): Promise<PackageJson> {
  const parsed: unknown = await Bun.file(join(ROOT, "package.json")).json();
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("package.json: expected a JSON object");
  }
  const record = parsed as Record<string, unknown>;
  for (const field of ["version", "description"] as const) {
    const value = record[field];
    if (typeof value !== "string" || value.trim() === "") {
      throw new Error(`package.json: "${field}" must be a non-empty string`);
    }
  }
  return parsed as PackageJson;
}

export interface SpawnOutcome {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Run a command in the repo root and capture its output as text.
 *
 * With `inherit`, the child shares this process's stdio instead (for commands the user watches).
 * Error policy stays with the caller: this only removes the repeated spawn option shapes.
 */
export function spawnSync(
  cmd: readonly string[],
  options: { inherit?: boolean; env?: Record<string, string> } = {},
): SpawnOutcome {
  const inherit = options.inherit === true;
  const result = Bun.spawnSync({
    cmd: [...cmd],
    cwd: ROOT,
    stdout: inherit ? "inherit" : "pipe",
    stderr: inherit ? "inherit" : "pipe",
    ...(options.env === undefined ? {} : { env: { ...process.env, ...options.env } }),
  });
  return {
    exitCode: result.exitCode ?? 1,
    stdout: inherit ? "" : (result.stdout?.toString() ?? ""),
    stderr: inherit ? "" : (result.stderr?.toString() ?? ""),
  };
}

/** Report one prefixed failure and exit; the one shape every checker script shares. */
export function fail(prefix: string, message: string): never {
  console.error(`${prefix}: ${message}`);
  process.exit(1);
}
