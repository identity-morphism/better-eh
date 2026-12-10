/**
 * Publishes a scheduled tag-data refresh through a pull request.
 *
 * The refresh rewrites `assets/*.txt.gz` and regenerates the embedded core vocabulary. Master
 * requires the `check` status, and only a run triggered by `push`, `pull_request`,
 * `pull_request_review`, `pull_request_target`, `deployment` or `deployment_status` reports a check
 * that satisfies it: a `workflow_dispatch` run counts for nothing, and a push or pull request made
 * with `GITHUB_TOKEN` starts no run at all. The refresh therefore rides `TAG_DATA_TOKEN`, a
 * fine-grained token with contents and pull requests write, which pushes the commit to a scratch
 * branch, opens the pull request that makes `ci.yml` run on a `pull_request` event, watches its
 * checks, and squash-merges the commit it validated.
 */

import { fail as failWithPrefix, spawnSync } from "./root";
const TARGET_BRANCH = "master";
const POLL_MS = 10000;
const MERGE_ATTEMPTS = 6;
const PUBLISHED: Readonly<Record<string, true>> = {
  "assets/tag-counts.txt.gz": true,
  "assets/tag-index.txt.gz": true,
  "src/tags/core-vocabulary.ts": true,
};

interface Options {
  branch: string;
  message: string;
}

interface PullRequest {
  number: number;
}

function redact(message: string): string {
  const token = process.env.TAG_DATA_TOKEN ?? "";
  // Real tokens are 40 characters; shorter values are local probes and would shred ordinary words.
  return token.length < 16 ? message : message.replaceAll(token, "***");
}

function fail(message: string): never {
  return failWithPrefix("publish-data", redact(message));
}

function parseArgs(argv: readonly string[]): Options {
  let branch = "";
  let message = "";
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === "--branch" && value !== undefined) {
      branch = value;
      index += 1;
    } else if (flag === "--message" && value !== undefined) {
      message = value;
      index += 1;
    } else {
      fail(`unknown argument ${flag}; expected --branch <name> --message <subject>`);
    }
  }
  if (branch === "" || message === "") {
    fail("usage: publish-data --branch <name> --message <subject>");
  }
  return { branch, message };
}

function read(args: readonly string[], env: Record<string, string> = {}): string {
  const result = spawnSync(args, { env });
  if (result.exitCode !== 0) {
    fail(`${args.join(" ")} failed: ${result.stderr.trim()}`);
  }
  // Untrimmed: `git status --porcelain` starts the first line with a significant space column.
  return result.stdout;
}

function attempt(args: readonly string[], env: Record<string, string> = {}): number {
  return spawnSync(args, { inherit: true, env }).exitCode;
}

function run(args: readonly string[], env: Record<string, string> = {}): void {
  const exitCode = attempt(args, env);
  if (exitCode !== 0) {
    fail(`${args.join(" ")} failed with exit code ${exitCode}`);
  }
}

function changedPaths(): string[] {
  return read(["git", "status", "--porcelain"])
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => line.slice(3).trim())
    .filter((path) => path !== "");
}

function openPullRequest(message: string, branch: string, auth: Record<string, string>): number {
  const listing = read(
    ["gh", "pr", "list", "--head", branch, "--state", "open", "--limit", "1", "--json", "number"],
    auth,
  );
  const open = (listing.trim() === "" ? [] : JSON.parse(listing)) as PullRequest[];
  const existing = open[0];
  if (existing !== undefined) {
    console.log(`publish-data: reusing pull request #${existing.number}`);
    return existing.number;
  }
  const url = read(
    [
      "gh",
      "pr",
      "create",
      "--base",
      TARGET_BRANCH,
      "--head",
      branch,
      "--title",
      message,
      "--body",
      "Scheduled tag data refresh. The release build picks up the new embedded counts.",
    ],
    auth,
  ).trim();
  const number = Number(url.split("/").pop());
  if (!Number.isInteger(number) || number <= 0) {
    fail(`could not read a pull request number from ${url}`);
  }
  console.log(`publish-data: opened pull request #${number}`);
  return number;
}

async function watchChecks(number: number, auth: Record<string, string>): Promise<void> {
  // A just-opened pull request may have no checks registered yet (`gh pr checks` then exits
  // non-zero with a "no checks reported" message): poll briefly until checks appear, so the
  // single --watch below is not racing registration. Any other probe outcome falls through to
  // the watch, which reports the real failure.
  for (let poll = 1; poll <= 6; poll += 1) {
    const probe = spawnSync(["gh", "pr", "checks", String(number)], { env: auth });
    const output = `${probe.stdout}\n${probe.stderr}`;
    if (probe.exitCode === 0 || !output.includes("no checks")) {
      break;
    }
    console.log(`publish-data: checks for #${number} not registered yet; waiting`);
    await Bun.sleep(15_000);
  }
  const exitCode = attempt(["gh", "pr", "checks", String(number), "--watch"], auth);
  if (exitCode !== 0) {
    fail(`pull request #${number} checks did not pass (gh pr checks exited ${exitCode})`);
  }
  console.log(`publish-data: pull request #${number} checks are green`);
}

async function mergePullRequest(
  number: number,
  sha: string,
  auth: Record<string, string>,
): Promise<void> {
  for (let poll = 1; poll <= MERGE_ATTEMPTS; poll += 1) {
    const merged = attempt(
      [
        "gh",
        "pr",
        "merge",
        String(number),
        "--squash",
        "--delete-branch",
        "--match-head-commit",
        sha,
      ],
      auth,
    );
    if (merged === 0) {
      return;
    }
    console.log(
      `publish-data: pull request #${number} is not mergeable yet (${poll} of ${MERGE_ATTEMPTS})`,
    );
    await Bun.sleep(POLL_MS);
  }
  fail(`pull request #${number} stayed unmergeable`);
}

async function main(): Promise<void> {
  const { branch, message } = parseArgs(process.argv.slice(2));
  const token = process.env.TAG_DATA_TOKEN;
  if (token === undefined || token === "") {
    fail("TAG_DATA_TOKEN is required: GITHUB_TOKEN pushes and pull requests start no check run");
  }
  const repository = process.env.GITHUB_REPOSITORY;
  if (repository === undefined || repository === "") {
    fail("GITHUB_REPOSITORY is required; this script publishes from a workflow");
  }
  const auth = { GH_TOKEN: token, GH_REPO: repository };
  const remote = `https://x-access-token:${token}@github.com/${repository}.git`;

  const paths = changedPaths();
  if (paths.length === 0) {
    fail("nothing to publish; the refresh did not change its data");
  }
  const unexpected = paths.filter((path) => PUBLISHED[path] !== true);
  if (unexpected.length > 0) {
    fail(`unexpected changes outside the published data: ${unexpected.join(", ")}`);
  }

  run(["git", "add", ...paths]);
  run(["git", "commit", "-m", message]);
  const sha = read(["git", "rev-parse", "HEAD"]).trim();
  console.log(`publish-data: ${sha.slice(0, 7)} carries ${paths.join(", ")}`);

  run(["git", "push", "--force", remote, `HEAD:${branch}`]);
  const number = openPullRequest(message, branch, auth);
  await watchChecks(number, auth);
  await mergePullRequest(number, sha, auth);
  console.log(`publish-data: squashed pull request #${number} into ${TARGET_BRANCH}`);
}

if (import.meta.main) {
  await main();
}
