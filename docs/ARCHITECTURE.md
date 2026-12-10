# Architecture

- **`src/app-shell.ts`**: boot, navigation, popstate and error rendering over one injected
  environment (URL, history, document, navigator, window, route views). **`src/app.ts`** supplies
  the browser globals and route table.
- **`src/view-lifecycle.ts`**: the one mount/teardown sequence — abort, panels, view mode, sticky,
  host clear, render, title, scroll — with every dependency defaulted from the host globals and
  overridden only where a test or the shell supplies its own.
- **`src/router.ts`**: route parsing, owned-route detection, link interception.
- **`src/routes/`**: `identity` (path regexes, scope/category tables, native marker) and one
  exhaustive route-view table (`prepare`, `load`, `parse`, `render`, `title`, `invalidate`, `feed`).
  A row prepares its own address (remembered filters, date-cursor redirect, history markers) and
  supplies its append feed, so the shell never names a kind. Document-backed kinds are rows behind
  the shared `documentView` builder; `load` and `parse` share one parse function, and `invalidate`
  drops a cached page after a view mutates it.
- **`src/transport/`**: the request plumbing every load goes through — `queue` (priority scheduler
  with concurrency and interval limits; tasks carry a `PriorityClass` literal only, the rate-limit
  purge selects by class via `purgeBelow`, and the response body is materialised inside the queued
  run, so the timeout and the slot cover the body, not just the headers), `http` (the shared
  `postForm`/`postJson` helpers every site mutation uses, and the one `classifyResponse` both paths
  share: login-wall and rate-limit are read from the body before the status on every response, and
  a rate limit purges queued speculation), `errors` (typed failures, `isCancelled`),
  `connection` (Save-Data/2G detection gating the background vocabulary download and reader
  prefetch) and `network-quality` (the one link-quality factor, applied once, to the prefetch byte
  budget). `loader` is the one page loader over transport and parser, with plain insertion-order
  LRU document and viewer-page caches, in-flight dedup for both, and stale-flag invalidation (an
  invalidated in-flight load never re-caches), plus typed failures and the one `DOMParser` seam
  (`parseHtml`) the data layer parses confirmation fragments through.
- **`src/fetch/`**: image warming only — a distance-ordered image cache, image preloading, and a
  prefetch window (configured depth, asymmetric only by the last step's sign, the link factor
  applied once to a per-window byte budget) that publishes each planned page's image state for the
  status strip.
- **`src/page-image.ts`**: page image display, retry ladder and give-up handling; one slot factory
  per mount owns the retry limit and abort/currency composition.
- **`src/reader-navigation.ts`**: one adapter per reader mode, carrying movement, HUD state, layout
  switching, click/swipe/keyboard intents and the visible zoom surface.
- **`src/site.ts`**: domains, display name, owned page paths, document-title joining, and the one
  builder for site page and per-gallery popup URLs.
- **`src/project.ts`**: the repository and issue-chooser URLs the bundle header and settings panel
  share.
- **`src/parse/`**: `viewer`, `gallery` (with `gallery-comments` extracted), `gallery-torrents`,
  `list`, `favorites`, `toplist`, `archive`, `torrents`, `home`, `my-tags`, `uconfig`, `query`
  (search/tag serialization), `pager`, `classify` (login-wall and 404 document checks), `errors`
  (`ParseMismatchError`; the shell already knows the route, so the error carries only the reason),
  shared title parsing, and `url` (http(s)-gated safe URLs, gallery identity/href helpers, the
  `gid`/token query).
- **`src/data/`**: `library` (one record per gallery; the parsed store is cached after the first
  read and every write keeps the cache current), `favorites` (folder cache, add/remove, bulk delete/move), `gallery-actions`
  (rating, tag and comment votes, comment posts and edits), `archive` (chooser POST),
  `gallery-torrents` (details and personalized links), `list-filters`, `list-date` (the app-owned
  posted-date range and date cursor), `my-tags` (set save/rename, watch/hide/colour/weight, add),
  `search-history`, and `quick-tags`. `gallery-actions` and `my-tags` also declare the transport
  contracts the gallery view and its panels share.
- **`src/tags/`**: `model` (expression grammar, toggling, the sign-presentation table), `db`
  (compact index, popularity attachment, storage cache, download, usage and prefix history; usage ids
  resolve by binary search over the key-sorted namespace arrays, so no whole-index id map is built, with the
  generated core as the synchronous fallback), `core-vocabulary` (generated plain text from
  `assets/`), `counts`, and one `text-codec` for both remote assets (gzipped text with a
  `built=`/`source=` header; counts join by exact namespace+key identity, and the header's build
  time stamps the cache TTL), `mirror` (asset hosts, fetch policy, refresh cadence), and `suggest`.
  `scripts/update-tag-index.ts` and `update-tag-counts.ts` regenerate the remote assets (an
  upstream-unchanged body keeps its `built=` stamp, so the weekly run stays quiet);
  `update-core-vocabulary.ts` regenerates the core and verifies with `--check`; `publish-data.ts`
  lands a scheduled refresh through a pull request (`gh pr checks --watch`), because master only
  accepts `check` from a run a non-`GITHUB_TOKEN` push or PR triggered.
- **`src/search-draft.ts`**: the tab-scoped committed query and free-text draft shared by the list,
  gallery and top bar.
- **`src/store.ts`**: one persistence seam over userscript value and session storage — strict
  versioned envelope, a `decode` normalizer per store (no shape-guard casts), record removal, one
  failure channel the shell reports; tests use the in-memory `testStorage` helper in
  `test/setup.ts`. **`src/storage-keys.ts`** is the one table of every `eh:*` storage key.
- **`src/emitter.ts`**: one listener seam (`subscribe`/`emit`) behind every in-app change.
- **`src/strings.ts`**: string primitives shared below the UI (`collapseWhitespace`), so storage,
  parsers and tag normalization fold whitespace alike.
- **`src/session.ts`**: the signed-in session (member id, login check); the one reader of the
  account cookie.
- **`src/settings-schema.ts`**: the single declaration of every scalar preference (default, control,
  bounds, hint); the store, panel, validation and import/export derive from it.
- **`src/views/`**: `viewer`, `gallery`, `gallery-torrents`, `archive`, `list`, `favorites`,
  `toplist`, `torrents`, `home`, `my-tags` and `settings` render modules; `viewer-shell.ts` owns
  the viewer shell's element contract (ids, lookup, icon seeding). The gallery composes
  `src/ui/gallery-tag-row.ts` for tags and
  keeps the header, grid and paging.
- **`src/view-mode.ts`**: the one owner of body view-mode classes.
- **`src/ui/`**: DOM helpers (`el`, the non-submitting `buttonEl`, inputs, icons); top bar and site
  tabs; the popover primitive every panel uses, tag combobox included; login gate; filter chips;
  quick-tag buttons and editor; title renderer; favorite popover and state; gallery tag
  row/rating/comments/tag menu; the pending-action protocol; banner/toast; result-card assembly;
  fact rows; form-control and live-region helpers; shared pager and paged-region; empty/error panel;
  sticky chrome measurer; jump row; the reader's prefetch strip; infinite-scroll sentinel;
  append-stable card grid; view scaling.
- **`src/tailwind.css` / `src/app.css`**: Tailwind v4 theme and utilities, shared components, and one
  stylesheet per feature (the import list in `src/tailwind.css` is the inventory). Shared recipes
  (interactive boxes, ghost
  icon buttons, tab/filter active treatment, uppercase eyebrows, scrolling-row fade, settings
  rows/fields, status lines) live in `app.css`; a feature sheet adds only its differences.
- **`src/style.css`**: viewer-only styles, compiled into the one app bundle in the final
  `reader` layer (declared last in `src/tailwind.css`), so layer order makes the reader outrank
  app components and utilities and the shell injects a single sheet (see `src/ui/styles.ts`) —
  `test/ui/style-layer.test.ts` pins that wiring. Selectors stay viewer-scoped (`#id`,
  `body.<state>`, `html:has(…)`, or a `reader-`/`hud-`/`img-error-`/`page-nav-` class) by
  convention, and any element whose `display` it sets hides through `[hidden]` rather than
  preflight.
- **`src/settings.ts` / `src/keymap.ts` / `src/log.ts` / `src/menu.ts`**: settings store, key
  bindings, debug logging, menu commands.

## Decisions reconsidered in the sixth audit pass

The project has no production users and no backwards-compatibility obligations, so this pass
re-derived every module decision from the problem (one image-first reskin of the owned routes) and
the hard constraints (userscript sandbox with exactly four GM grants, one unminified bundle,
uncontrolled site HTML, pinned Bun toolchain, bundle size budgets). Superseded: the binary tag
codecs (front-coded index, hashed counts, shared header and base64 — one gzipped text codec now,
joining counts by exact namespace+key identity instead of a 40-bit folded-name hash; measured on
the shipped assets, front-coding bought 4.5% on the wire for ~430 hand-written lines), the opaque
numeric `Priority` and its predicate purge (tasks carry the class literal; `purgeBelow` selects by
class), headers-only request timeouts (the queue materialises the body inside the run, so timeout,
abort and the concurrency slot cover the transfer), GET/POST throttle divergence (one
`classifyResponse` for both paths, purge included; a throttle phrase on a 2xx page purges queued
speculation without rejecting the page — legitimate pages quote it — and only a non-2xx throttle
rejects), four compounding prefetch adaptations
(measured direction/dwell EWMA, double-applied link factor — depth is the configured count,
asymmetric only by the last step's sign, the factor applies once to the byte budget), pair-keyed
LRU aliasing with generation snapshots (plain insertion-order LRU, in-flight dedup for documents as
well as viewer pages, stale flags instead of copied generation maps; the routes-level stale set
went with it), the store's shape-guard casts (each store now supplies the `decode` normalizer it
already had, and every `eh:*` key string lives in the one `storage-keys` table), `ParseMismatchError`'s
router-owned route field (dead weight that inverted the parse/routes layering), optional route
sanity with a manual viewer bypass (sanity is required per spec; the loader path runs it too),
any-scheme anchor hrefs and off-site popup targets (http(s) and site-host gates at the parse edge),
unchecked inline-script gallery credentials (script gid/token must match the page URL identity),
fabricated `"Untitled"` titles in parsed data (data stays honest; the title renderer owns the
display fallback), the settings panel's standalone draft (a test-only second engine over the same
bindings; the view's shared draft is the only owner), and the continuous reader's delegation stack
(inlined into the adapter). `TagGroup.ns` is a known/raw sum type over `NamespaceId`, and
`PageData.imgSrc` is `string | null`, so invalid states the old strings encoded are
unrepresentable. The embedded core is plain text and its size ceiling rose to match (same
1,571-tag selection; gzipped, the bundle shrank). The fifth pass's other supersessions stand.
Full record: [ADR 0001](adr/0001-sixth-audit-pass.md).

Consciously kept, with reasons: the separate sanity module (it is the native-fallback gate per
route kind, and parsers are reused for append pages without rejection; this pass made its wiring
required instead of folding it in); the hand-rolled abort linking (each site needs a side effect no
signal composition provides — splice-and-reject while queued, abandon-the-wait-but-keep-the-load,
the protected-join gate — and `AbortSignal.any` would still need a fallback path for older
manager sandboxes; the wait now preserves the caller's abort reason); the injected shell
environment (one production caller is inherent to a userscript entry point and the boot tests earn
the seam; its lifecycle deps now default from globals instead of eight shell lambdas); single
reader adapters for single/spread (the spread companion-fetch guards are race-tested and covered
only through full viewer mounts, so unifying them waits until the seam has direct tests — the
network dedupe already prevents double fetches); the Tailwind pipeline with its ordered component
sheets (layers, not order, decide the viewer contest, and the layer test gates the wiring);
the generic snapshot policy, mirror fetch shape and three-stage version gates (genuinely different
failure modes and actors); the hand-rolled watch/serve in `build.ts` (`bun build --watch` would
restart the process and bounce the dev-server port); and the `publish-data` token dance itself
(GitHub-fixed: `GITHUB_TOKEN` pushes start no run and `workflow_dispatch` satisfies no required
check — only its hand-rolled CI polling was replaced, by `gh pr checks --watch`).
