# Agent instructions — Better EH

Better EH is one unminified userscript for `e-hentai.org` and `exhentai.org`. It renders the
routes the site already serves (listings, gallery, reader, favorites, home, toplist, torrents,
archive, news, My Tags, `/uconfig.php`); everything else stays native, and `?eh_native=1`
hands any owned page back to the site. [Architecture](docs/ARCHITECTURE.md) owns the module map.

Read the canonical document per domain instead of re-deriving it, and update that document when
behaviour changes:

- Usage, controls and known limits: [README.md](README.md)
- Module map and domain vocabulary: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Setup, checks, CI, releases, debugging, settings and storage:
  [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- Security reporting and data handling: [SECURITY.md](SECURITY.md)
- Store listing copy, hand-synced to Sleazy Fork: [docs/listing/en.md](docs/listing/en.md) and
  [docs/listing/zh-CN.md](docs/listing/zh-CN.md)

Docs and comments describe the present system only. Keep changelogs, dated status notes and
superseded plans out of the tree; git history keeps the past. Verify flags, paths, keys and
versions against live code and manifests (`package.json`, `bunfig.toml`, `.github/workflows/`)
before writing them down. One current schema per store: an absent or outdated settings record
(`eh:settings:v2`) restarts from schema defaults rather than a migration shim.
Greenfield: challenge established conventions and break internal APIs freely — prefer a
first-principles rewrite over patching a superseded design, delete the old path entirely
(schema fields, fallbacks, dual formats) and migrate every in-repo caller and fixture in
the same change. Bump the owning version or schema instead of writing tolerant readers;
keep tolerance only at boundaries we do not own, such as the upstream formats the parsers
under `src/parse/` consume.

## Toolchain — the pinned Bun is load-bearing

Bun bundles, type-checks, lints, formats and serves. `package.json` pins `1.5.0` twice
(`packageManager` and the `bun` devDependency); Dependabot ignores `bun`, so bump both places
together by hand, then run `bun run check && bun run test`. CI bootstraps with `1.5.0`
(`oven-sh/setup-bun@v2` in `.github/workflows/ci.yml`) to install dependencies and that pinned
binary. Every package script runs `./node_modules/.bin/bun …`, so prefer `bun run <script>`:

- `bun lint`, `bun fmt` and `bun check` are built into Bun 1.5.0. The package scripts still pass
  `--no-script` so they never recurse back into themselves; use `bun run lint`, `bun run lint:fix`,
  `bun run format` and `bun run typecheck`.
- Fresh clone: `bun install`. Once per clone: `prek install` (hooks run pinned `bun lint --fix`
  and `bun fmt --no-script`; there is no package script for it).
- Tailwind CSS v4 (`@tailwindcss/cli` ^4.3.5) compiles inside `build.ts`; there is no separate
  Tailwind step. Lint/format options live in `bunfig.toml` (print width 100, sorted imports).

## Verification loop (CI order)

```bash
bun run check:generated  # src/tags/core-vocabulary.ts against assets/*.txt.gz
bun run check            # format:check + lint + typecheck + check:docs
bun run audit            # dependency advisories at moderate severity and up; CI runs it alone
bun run build            # Tailwind -> .cache/app.css, bundle + header -> dist/ (git-ignored)
bun run test             # fixtures: parse, data, tags, transport, fetch, routes, viewer, ui, scripts
bun run test:coverage    # same suite plus the 90% src/ line floor CI enforces
bun run check:header && bun run check:size && bun run check:release-tag  # need the build first
bun run test:browser     # after build; Playwright Chromium + axe, local fixtures only
SMOKE_BROWSERS=chromium,firefox bun run test:browser  # adds the Firefox core pass (CI does this)
```

Fast loops — keep `--isolate` (one fresh global per file; the shell and views read globals
directly, so leaked state would hide bugs):

```bash
./node_modules/.bin/bun test --isolate test/parse/gallery.test.ts
./node_modules/.bin/bun test --isolate test/parse/gallery.test.ts --test-name-pattern "<name>"
bun run dev              # watch, rebuild, serve http://localhost:8080/better-eh.user.js
PORT=8081 bun run dev    # --port 8081 / --port=8081 also work when :8080 is taken
```

`bun run check:live` parses the public site and is the weekly advisory canary
(`.github/workflows/live-parsers.yml`), not a PR gate; run it when diagnosing live HTML drift.

## Layout invariants — extend the existing seams, do not fork them

- Flow: `src/main.ts` boots `src/app-shell.ts` (navigation, popstate, error rendering), which
  dispatches through `src/router.ts` and the exhaustive route table in `src/routes/index.ts`
  (`identity.ts` matchers, `types.ts` `Route`/`RouteView`). A new owned page is a row there plus
  a view in `src/views/` supplying `prepare`, `load`, `parse`, `render`, `title`, `seed` and
  `invalidate`, plus `feed` for endless scroll; a document-backed row also supplies the required
  `sanity` check (`loadPage` stays optional). The shell hides the document at `document-start`
  until ready and strips the site ad loader (`src/site-ads.ts`).
- Parsers: `src/parse/*` is HTML in, typed data out, and takes the URL it needs. A parser change
  ships a fixture in `test/fixtures/` and a test under `test/parse/`; Bun has no DOM, so
  `test/ui/dom.ts` supplies a linkedom document. `parse/sanity.ts` is the native-fallback gate,
  so a shape mismatch renders the site page instead of a broken app page.
- Loading: every load goes through `src/transport/` (`loader`, `queue`, `http`, `lru`); image
  warming and prefetch live only in `src/fetch/`. Keep new requests on that plumbing.
- State: `src/store.ts` is the one persistence seam (strict `{version, values}` envelope, one
  failure channel). Every `eh:*` key string is defined once in `src/storage-keys.ts`; scalar
  preferences are declared once in `src/settings-schema.ts` and reader bindings in
  `src/keymap-schema.ts`; `src/session.ts` is the sole reader of the account cookie. Add a key,
  preference or binding to its table instead of adding a parallel store.
- CSS: one injected stylesheet. `src/tailwind.css` imports the feature sheets (its import list
  is the inventory); shared recipes live in `src/app.css`, a feature sheet adds only its
  differences, and the reader sheet `src/style.css` is declared last so it outranks app rules.
  Reader selectors stay viewer-scoped (the forced-colors block is the deliberate exception).
  Tailwind scans only `src/` TypeScript and HTML: utility-shaped words under `src/` emit real
  utilities and grow the bundle, while words in tests, docs and tag data emit nothing.
  `test/ui/style-layer.test.ts` pins the layer wiring.
- Generated files: `src/tags/core-vocabulary.ts` is the only generated source in `src/`
  (format/lint-ignored in `bunfig.toml`). Regenerate it with `bun run update:core-vocabulary`,
  never by hand; `assets/tag-index.txt.gz` and `assets/tag-counts.txt.gz` regenerate only via
  `bun run update:tag-index` / `update:tag-counts` (weekly workflows, `scripts/publish-data.ts`).

## Hard rules and footguns

- `version` in `package.json` belongs to releases: `bun run release` (patch, minor, major or an
  explicit `X.Y.Z`, optional `--push`) on a clean `master` bumps, builds, commits and tags
  `vX.Y.Z`, and `.github/workflows/release.yml` rebuilds from the tag. CI fails hand bumps
  (`check:pr-version`, `check:release-tag`). Never commit `dist/`; `.cache/`, `coverage/` and
  `.worktrees/` stay git-ignored too.
- Keep the bundle unminified and exactly as Bun prints it: Sleazy Fork rejects minified scripts
  (`build.ts` sets `minify: false`, Tailwind runs without `--minify`). Size budget in
  `scripts/check-bundle-size.ts`: 1024 KiB raw and 256 KiB gzipped, with part ceilings for app
  CSS (140 KiB), the viewer sheet (27 KiB) and embedded vocabulary (56 KiB). A breached app CSS
  ceiling names the rules the change added against `scripts/app-css-baseline.txt`; an intended CSS
  change regenerates it with `bun run update:css-baseline` after a build.
- Scope boundary: render the pages the site already serves. Keep login, rate-limit and paid-access
  behaviour intact, and fetch only gallery files the page already requests; unlisted addresses
  ([README known limits](README.md#known-limits)) stay native by design.
- Tests preload `test/setup.ts` (`bunfig.toml`), which stubs `GM_getValue`, `GM_setValue` and
  `GM_deleteValue`, clears the GM map and library/favorite/anchor caches per test, and creates an
  empty `.cache/app.css` when missing so a fresh checkout runs without a build; `bun run build`
  writes the real sheet that `src/ui/styles.ts` text-imports.
- Never put session values in fixtures, screenshots, issues or logs: `ipb_member_id`,
  `ipb_pass_hash`, `sk`, `igneous`, cookie headers, and the gallery token in `/g/<id>/<token>/`.
  Fixtures carry no session values and no real uploaded images. Report security problems only
  through [SECURITY.md](SECURITY.md) advisories.
- TypeScript is strict (`tsconfig.json`: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `erasableSyntaxOnly`, no unused locals/parameters) and lint is type-aware with
  `maxWarnings = 0` (`bunfig.toml`: `interface` types, separate type imports, no cycles, import
  order, switch exhaustiveness). Fix findings with `bun run lint:fix` / `bun run format` instead
  of adding disables.
- One concern per pull request; commit subjects use `feat:`, `fix:`, `docs:`, `test:`,
  `refactor:` or `chore:`. `master` is the CI and release branch (`.github/workflows/ci.yml`
  runs on push and pull requests to `master`).
