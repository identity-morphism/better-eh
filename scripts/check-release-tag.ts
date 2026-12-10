/**
 * Fails when the checked-out version is not the newest release tag.
 *
 * `bun run release` bumps `package.json`, builds and commits the bundle, and tags the same commit.
 * A version committed without its tag — or a tag that skips the version — is drift: the release
 * asset would advertise a version no release exists for, and the next release has to guess which
 * number is free. Master therefore only ever carries versions that are already tagged.
 */

import { join } from "node:path";

import { fail, readPackageJson, ROOT, spawnSync } from "./root";
import { DIST_PATH, newestReleaseTag, readHeaderVersion } from "./version.ts";

const pkg = await readPackageJson();
const distFile = Bun.file(join(ROOT, DIST_PATH));
if (!(await distFile.exists())) {
  fail("release-tag", `${DIST_PATH} is missing; run \`bun run build\` first`);
}
const built = readHeaderVersion(await distFile.text());
if (built !== pkg.version) {
  fail(
    "release-tag",
    `dist reports @version ${built ?? "<missing>"} but package.json is ${pkg.version}; run build`,
  );
}

const tags = spawnSync(["git", "tag", "--merged", "HEAD", "--list", "v*"]);
if (tags.exitCode !== 0) {
  fail("release-tag", `cannot list tags: ${tags.stderr.trim() || "not a git checkout"}`);
}
const newest = newestReleaseTag(tags.stdout.split("\n").filter(Boolean));
if (newest === null) {
  console.log(`release-tag: no release tags yet; package.json ${pkg.version} starts the series`);
  process.exit(0);
}
if (newest !== `v${pkg.version}`) {
  fail(
    "release-tag",
    `package.json is ${pkg.version} but the newest merged release tag is ${newest}; ` +
      "release versions are tagged where they are bumped. Run " +
      "`bun run release <patch|minor|major> --push` instead of committing a version on its own.",
  );
}
console.log(`release-tag: package.json ${pkg.version} matches ${newest} and the built bundle`);
