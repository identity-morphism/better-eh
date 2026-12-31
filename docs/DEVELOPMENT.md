# Development

## Requirements

- [Bun](https://bun.sh/) bundles, type-checks, lints, formats and serves. Exact version 1.5.0 is
  pinned twice in `package.json` (`packageManager` and the `bun` devDependency); the `package.json`
  scripts go through `./node_modules/.bin/bun`, and CI bootstraps with 1.5.0 to install
  dependencies and that binary. Two exceptions run outside the pinned binary: `build.ts` spawns
  the Tailwind CLI, and CI installs Playwright with `bunx`. Dependabot ignores the `bun` pin, so
  bump it by hand in both places together, then run `bun run check && bun run test`. A bump only
  lands when the gates pass on the new binary.
  `prek` runs the pinned `bun lint --fix` and `bun fmt --no-script` (install the hooks once per
  clone with `prek install`; there is no package script for it). Bun 1.5.0 provides `lint`, `fmt`
  and `check`; the package scripts pass `--no-script` so they never recurse into themselves.
- Tailwind CSS v4 is compiled by `build.ts`; no separate step is required.

## Setup

```bash
bun install
```

## Reporting

- Read [Known Limits](../README.md#known-limits) first; several native pages are deliberate.
- Search open and closed issues for the route and symptom, then use the
  [issue templates](https://github.com/identity-morphism/better-eh/issues/new/choose).
- A broken page is usually a site HTML change. Name the route (listings at `/`, `/popular`,
  `/watched`, categories and `/tag/…`; `/g/…` gallery; `/s/…` reader; favorites, toplist, torrents,
  gallery torrents, My Tags, `/uconfig.php`) and paste the console
  output with debug logging on.
- The script matches `https://e-hentai.org/*` and `https://exhentai.org/*` only. Problems in another
  manager's sandbox or another userscript belong upstream.
- Never paste session data. A URL from a signed-in tab can carry `ipb_member_id`, `ipb_pass_hash`,
  `sk`, `igneous`, or the gallery token in `/g/<id>/<token>/`; anyone who sees them has your
  account. Zero ids and tokens, crop the address bar, and keep cookie headers out of reports.
  Fixtures follow the same rule: no session values, no real uploaded images. Report security
  problems through [advisories](https://github.com/identity-morphism/better-eh/security/advisories/new),
  not an issue; see [SECURITY](../SECURITY.md).

## Pull requests

- One concern per pull request; parser fixes, styling and new pages review at different speeds.
- Parser changes come with a test. Fixtures live in `test/fixtures/`, `test/ui/dom.ts` gives them a
  linkedom document, and `test/parse/` shows the shape.
- Leave `version` in `package.json` and `dist/` to releases: `bun run release` owns the bump, and
  the release workflow builds the bundle from the tag. The full release flow is under
  [Releasing](#releasing).
- Keep the bundle unminified; Sleazy Fork rejects minified listings.
- Commit subjects use `feat:`, `fix:`, `docs:`, `test:`, `refactor:` or `chore:`.

## Scope

The script renders pages the site already serves and leaves the rest native behind `?eh_native=1`.
Changes that defeat login, rate limits or paid access, or fetch gallery files the page does not
already request, are out of scope. New owned routes are welcome when the site's own page is
unreadable with the shell: add the row to `src/routes/index.ts` and a view beside the others. A
route view supplies `prepare`, `load`, `parse`, `render`, `title`, `seed` and `invalidate`, plus
`feed` for endless scroll. A document-backed row also supplies the required `sanity` check; its
`loadPage` is optional.

## Static checks

```bash
bun run check            # format check + lint + type check + check:docs
bun run test             # fixtures across parse, data, tags, transport, fetch, routes, viewer, ui and scripts; one global per file
bun run test:coverage    # the same suite, then the src/ line-coverage floor CI enforces
bun run test:browser     # built userscript smoke gate (Playwright, local fixtures, axe)
bun run check:header     # built bundle metadata: matches, grants, update URLs, version
bun run typecheck        # built-in type checker through the pinned Bun
bun run lint             # pinned bun lint --no-script
bun run lint:fix         # bun lint --no-script --fix
bun run format           # bun fmt --no-script
bun run format:check     # bun fmt --check --no-script
bun run audit            # dependency vulnerabilities at moderate severity and up, its own CI step
bun run check:docs       # every src/ module is named in docs/ARCHITECTURE.md
bun run check:pr-version # fails when a pull request moves the release version (CI passes the PR base SHA; a bare run defaults to origin/master and skips when that ref does not resolve or has no `package.json`)
```

Lint and format options live in [`bunfig.toml`](../bunfig.toml). Bun has no DOM: `test/ui/dom.ts`
supplies a linkedom document over `test/fixtures/`, and `bunfig.toml` preloads `test/setup.ts`,
which stubs `GM_getValue`, `GM_setValue` and `GM_deleteValue`.

## Build and dev server

```bash
bun run build           # Tailwind + bundle + header into dist/
bun run dev             # watch, rebuild, and serve on :8080
PORT=8081 bun run dev   # --port 8081 / --port=8081 also work when :8080 is taken
```

`build.ts` compiles `src/tailwind.css` into `.cache/app.css` (Git-ignored), imported as text and
injected with `GM_addStyle` when the manager provides it, or appended as a marked `<style>`
element when it does not.

The build emits one stylesheet. Layer order puts the viewer sheet last, so its rules outrank app
components and utilities. [Architecture](ARCHITECTURE.md) owns the selector contract for that
sheet, and `test/ui/style-layer.test.ts` pins the wiring. Viewer-scoped selectors keep the brief
paint before boot honest. At that point the shell has not hidden the document or removed the
host stylesheets yet. A page's own unlayered CSS would outrank every layered app rule, but the
sweep deletes those sheets and the document stays hidden until the shell is ready, so no gate
needs to observe that contest.

Live reload runs through the dev server URL, `http://localhost:8080/better-eh.user.js`. Open that URL and
click **Track external edits** (not "Install") in the Violentmonkey installer, then tick **Reload
tab**. Violentmonkey re-fetches every ~500 ms, reinstalls on byte changes and reloads the matching
tab; its docs call this
[external-editor development](https://violentmonkey.github.io/posts/how-to-edit-scripts-with-your-favorite-editor/).
A rebuild is a full page reload, and `localhost` installs have "check for update" disabled by design
([violentmonkey#1020](https://github.com/violentmonkey/violentmonkey/issues/1020)), so reinstall
from the URL after closing the installer tab.

The size budget caps the bundle at 1024 KiB raw and 256 KiB gzipped. `scripts/check-bundle-size.ts` defines both limits and the per-part ceilings: app CSS 140 KiB, viewer sheet 27 KiB, embedded vocabulary 56 KiB of plain text. The gzip figure is the size a manager downloads.
`bun run check:size` enforces both, prints the measured sizes, and prints the app CSS, viewer sheet
and embedded vocabulary as a share of the raw bundle. A breached app CSS ceiling also diffs the
sheet's rule preludes against `scripts/app-css-baseline.txt` and names the rules the change added,
because one utility emitted by a stray word in a comment costs its whole `@property` support block.
An intended CSS change regenerates that baseline with `bun run update:css-baseline` after
`bun run build`. `bun run check:header` checks the same file's
metadata: both matches, the five grants, `@noframes`, `@run-at document-start`, update and
download URLs, homepage and support URLs, `@name`, `@namespace`, `@description`, `@license`,
`@author` and `@icon`, the localized names and descriptions, and `@version` against
`package.json`. `src/tags/core-vocabulary.ts` is the only generated source in
`src/`; `bun run check:generated` verifies it against the checked-in assets, and
`bun run update:core-vocabulary` regenerates it.

## Releasing

```bash
bun run release patch   # minor, major, or an explicit X.Y.Z also work
bun run release patch --push
bun run verify:release  # after the repository is public and the tag is pushed
```

The release script requires a clean tree and `master`, bumps `package.json`, builds the bundle to
verify its header, commits `package.json`, and tags `vX.Y.Z`; `--push` sends commit
and exact tag atomically. The tag starts `.github/workflows/release.yml`, which rebuilds from the
tag, fails unless `package.json` and the bundle header agree, then creates the GitHub Release with
`dist/better-eh.user.js` attached. `.github/release.yml` only groups generated notes. Rerun a failed
publication with `gh workflow run release.yml --ref vX.Y.Z`.

`dist/` is never committed: the release workflow builds the bundle from the tag and attaches it to
the GitHub Release, and that asset is the canonical update source: installs and update checks read
`https://github.com/identity-morphism/better-eh/releases/latest/download/better-eh.user.js`. CI
builds the bundle locally for `check:header`, `check:size` and the browser smoke gate, and uploads
it as a workflow artifact.

`bun run check:pr-version` fails a pull request that moves the version, and managers update only on
a version change. `bun run check:release-tag` requires the newest merged `vX.Y.Z` tag to equal
`package.json` and the bundle header; because `bun run release` bumps, builds, commits and tags in
one step, a version only exists on its release commit, and the script refuses to start until a
version committed alone is tagged or reverted. It reads the built bundle, so run `bun run build`
first, and it passes when the repository has no `vX.Y.Z` tag yet.

A dependency that changes the bundle (a Tailwind bump rewrites its CSS) needs no special checkout
handling: pull requests never commit `dist/`, and the release build produces the published artifact.
Dependabot leaves the `bun` pin alone: stable Bun resolves `bun lint` back to the `lint` script and
exits 0.

`overrides` in `package.json` lifts `domutils` to `^4.0.3`, the first release past its advisories:
the test DOM reaches it through `linkedom` → `htmlparser2`, and the same major keeps the API the
fixtures use. `bun run audit` is a CI step of its own rather than part of `bun run check`, so a
transitive advisory never blocks the format, lint and type check loop.

CI installs Chromium and Firefox for Playwright and runs the smoke gate against the built bundle and
local fixtures. Chromium boots every owned view (list, gallery, reader, favorites, toplist, torrents,
home, settings, gallery torrents, archive, My Tags, news) and checks the shell, search routing and tag
combobox that unit tests cannot boot end to end. It opens the filter, favorite and tag menus, runs a
signed-in favorite through a history round trip, a posted-date range through its rewrite to the
site's date cursor, and a parser-sanity failure through the automatic `?eh_native=1` fallback. It
also emulates a Pixel viewport, forced colors and reduced motion; `SMOKE_BROWSERS=chromium,firefox`
adds the Firefox core pass. Axe runs in Chromium over the shell and every open panel, with the
`wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa` tags. The forced-colors pass disables
`color-contrast`. Firefox runs the same smoke checks without axe.

`bun run check:live` fetches a listing, the popular tab, a gallery, one of its pages, the toplist
and the news page from the public site, then runs the app's parsers and sanity checks. The weekly
**Live parser canary** workflow runs it and opens an issue on failure; it is advisory, not PR CI.

Sleazy Fork (<https://sleazyfork.org/en/scripts/606064-better-eh>) syncs from the latest GitHub
release asset
(`https://github.com/identity-morphism/better-eh/releases/latest/download/better-eh.user.js`), so
publishing needs no upload there; point the listing's **Source Syncing** URL at that asset once.
Greasy Fork's importer follows GitHub's redirect to the asset CDN. Installed copies still update
only when `@version` changes, so the GitHub release remains the release step, and the listing can
lag a release until its next sync. Sleazy Fork serves the bundle through its own update endpoint,
rewrites `@updateURL`/`@downloadURL` for installs, and rejects minified scripts.
`bun run verify:release` compares the listing's version too, but only warns.

The build publishes Bun's output verbatim. No formatter or minifier runs, and Tailwind CSS
builds without `--minify`. Bun already keeps names and statement breaks, so a formatter pass
would only re-wrap lines. Any minifier would break the unminified requirement.

## Tag data refresh

`Update tag popularity` (Mondays 05:17 UTC) and `Update tag vocabulary` (Mondays 05:47 UTC) rewrite
`assets/*.txt.gz` and regenerate `src/tags/core-vocabulary.ts`, and exit when the upstream release
has not moved (an unchanged body keeps its header `built=` stamp, so the bytes stay identical). A real refresh also changes the built bundle, because it inlines the core counts; the
release build picks that up, so the refresh pull request never touches `dist/`.

Master requires the `check` status, and only a run triggered by `push`, `pull_request` (or
`pull_request_review`, `pull_request_target`, `deployment`, `deployment_status`) reports one; a
`workflow_dispatch` run does not count, and a push or pull request made with `GITHUB_TOKEN` starts no
run. So `scripts/publish-data.ts` publishes through the `TAG_DATA_TOKEN` secret (fine-grained,
**Contents** and **Pull requests** write): it commits only the changed paths among the two assets
and the generated core `src/tags/core-vocabulary.ts`, on the runner, force-pushes
`automation/tag-popularity` (or `automation/tag-vocabulary`), opens the pull request with that
token so `ci.yml` runs, waits for its checks to register and watches them with
`gh pr checks --watch`, and squash-merges with `--match-head-commit`, retrying while the pull
request stays unmergeable. A rerun reuses the open pull request and overwrites the branch. Missing
secret: the publish fails with `TAG_DATA_TOKEN is required`. Rerun from the Actions tab or
`gh workflow run update-tag-counts.yml`.

## Settings and debugging

- Settings are one versioned `eh:settings:v2` value; an absent or outdated record starts from the
  schema defaults.
- Site preferences are **not** ours: `/uconfig.php` renders in-app from the live form
  (`parseUconfig`), so a save posts every field back with only your changes applied, and fields the
  script has never heard of survive the round trip.
- Posted-date ranges use app-owned `eh_since`/`eh_until`, not site filters. Boot rewrites the range
  to the site's date cursor (`seek`) and bounds results client-side; the pager's Seek field still
  uses the site cursor.
- Storage keys: every key string is defined once in `src/storage-keys.ts` (envelope versions stay
  per module). The Watched listing's last-visit stamp is `eh:watched-seen:v1`. The tag caches are `eh:tag-index:v3` and `eh:tag-counts:v4`. Each holds a
  `{version, values}` envelope whose value is a decoded object (`{updated, payload}`), not the
  downloaded text. The embedded core powers suggestions before any download; the full index upgrades in
  the background at idle and refreshes weekly. The cache stamp is when the asset was stored,
  judged against the seven-day TTL; the header's `built=` time is informational only.
- Picking a suggestion teaches the combobox that tag for the exact typed prefix (namespace-scoped
  searches learn their own). Remembered completions outweigh the popularity prior, halve every
  30 days, expire after 90 days, and stay in a bounded 256-entry store. Picking a tag also writes
  the separate usage store. That store keeps at most 256 tags. It has no expiry or halving.
  Recent picks rank higher: a pick from the last day adds up to 60 points, from the last week 40,
  from the last month 20, on top of ten points per pick capped at 100.
- The **Better EH** settings section edits every preference, including reader layout/direction,
  data-saver mode, key bindings and JSON backup. The backup file carries the settings plus the
  library, quick tags, search history and tag learning: on import the settings land in the draft
  for Apply while the data sections merge immediately (library records by latest activity per
  field group, quick tags and searches by newest use, learning counts summed), and a
  settings-only export from an older version still imports. The userscript menu toggles the default reading
  mode, infinite scroll (feed and gallery independently, applied to open views), tag suggestions and
  debug logging, plus a keymap reset, refresh/clear commands for cached tag data and an
  Export backup JSON command. A refused
  storage write shows one toast. Settings, the library, tag snapshots and tag learning also sync
  live between tabs through `GM_addValueChangeListener` (registered on the first write when a
  manager injects it late); stores without a cache pick the change up on their next read.
- Favorites add/remove needs a session: without one the folder menu shows a login prompt, a failed
  folder load links to the native dialog, and favorites/settings render a login gate.
