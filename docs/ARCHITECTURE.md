# Architecture

Better EH is a single unminified userscript bundle that renders the routes `e-hentai.org` and
`exhentai.org` already serve: listings, galleries, the reader, favorites, My Home, toplists,
torrents, gallery torrents, My Tags, `/uconfig.php`, the archive chooser and the news page. Every
other address stays native, and `?eh_native=1` hands any owned page back to the site. This map
names the modules by responsibility; [Development](DEVELOPMENT.md) covers checks, releases and
debugging, and the [README](../README.md) is the user manual.

- **`src/main.ts`**: the entry point boots the shell and installs the window error listeners.
- **`src/app-shell.ts`**: boot, navigation, popstate and error rendering. It reads the browser
  globals directly, like every view; only the route table is injected
  (`createAppShell(routeView)`), so tests install their DOM, history and location fakes on the
  globals and serve fixture pages through fake route views. The shell owns the page-advance slot:
  views register their endless-scroll fetch through the view context, so a history restore can
  pull pages one at a time, and a view that positions the page itself cancels that restore
  through the same context (the lifecycle owns the suppression, beside the restore it stops).
  It hides the document until the shell is ready, strips the site's ad
  loader (`src/site-ads.ts`), warms the tag vocabulary at idle, and reports refused storage
  writes once. A link starts at the top unless it is a page turn inside the gallery already
  showing: that keeps the reader's place, which the mount has to restore because emptying the
  host clamps the offset away.
- **`src/view-lifecycle.ts`**: the one mount/teardown sequence: close panels, abort the previous
  view, reset view mode, dispose sticky tracking, clear the host, render, title, start sticky
  tracking, focus and scroll restore. Dependencies default from the host globals; scroll
  restoration is the one step the shell supplies. A mount that positions the page itself cancels
  its own restore through `cancelScrollRestore`, scoped to that mount. The cross-fade is a
  dependency too, so only a fresh navigation asks for one: `src/ui/view-transition.ts` holds
  `crossFade`, which runs the mount directly when the document cannot start a transition.
- **`src/router.ts`**: route parsing, owned-route detection and link interception.
- **`src/routes/`**: `identity` (path regexes, scope/category tables, the native marker) and
  `types` (the `Route` sum type and the `RouteView` contract). `index.ts` holds the exhaustive
  route-view table: each row pairs a URL matcher with an adapter carrying `prepare`, `load`,
  `parse`, `render`, `title`, `seed`, `invalidate` and `feed`. A row prepares its own
  address (remembered filters, the date-cursor rewrite, history markers) and supplies its append
  feed, so the shell never names a kind. Document-backed kinds are rows behind the shared
  `documentView` builder, whose spec also carries the required `sanity` check, an optional
  `request` rewrite, paging and freshness. Each document-backed kind layers its own eight-entry
  parsed-data cache over the loader, so history moves serve from cache without a refetch. Parsed
  appended pages live in one 128-entry cache shared by the paginating kinds, which outlives the
  loader's document LRU and empties on any route's invalidation (the gallery row also
  recalls/seeds the reader's thumb cache, so appends and jumps share fetched pages). Fresh kinds
  (viewer, archive, settings) bypass the parsed-data cache.
- **`src/transport/`**: the request plumbing every load goes through. `queue` is the priority
  scheduler: tasks carry a `PriorityClass` literal, `purgeBelow` selects by class, the response
  body is materialised inside the queued run so the concurrency slot covers the transfer, and the
  timeout is an idle timer re-armed on every chunk, so a slow transfer that keeps arriving is never
  cut off. `http` holds the shared `postForm`/`postJson` helpers and the one `classifyResponse`:
  a throttle phrase on a 2xx page purges queued speculation without rejecting the page, and only
  a non-2xx throttle rejects; the loader reads its login wall after the status and HTML checks.
  `errors` holds the typed failures and `isCancelled`. `connection` detects Save-Data/2G and
  gates the idle vocabulary download and reader prefetch; it also owns the one link-quality
  factor, applied once to the prefetch byte budget (`networkByteBudget`). `loader` is the one page loader
  over transport and parser, with promote-on-access LRU caches (least-recently-used eviction),
  in-flight dedup for documents and viewer pages, dual-key viewer caching, stale-flag
  invalidation, and the one `DOMParser` seam (`parseHtml`) the data layer parses confirmation
  fragments through. `lru` is the cache primitive.
- **`src/fetch/`**: image warming only: a distance-ordered image cache (`image-cache`), the warmed
  elements it keeps in the DOM (`images`), and a prefetch window (`prefetch`: configured depth, asymmetric only by the last step's sign, the link factor
  applied once to a per-window byte budget) that publishes each planned page's image state and
  its own warming plan for the status strip.
- **`src/page-image.ts`**: page image display, retry ladder and give-up handling; one slot
  factory per mount owns the retry limit and abort/currency composition.
- **`src/reader-navigation.ts`**: the facade that picks one adapter per reader mode at mount.
  Single and spread adapters live in `reader-navigation-adapters.ts`, continuous scrolling in
  `reader-continuous.ts`, and click/swipe intents in `reader-mode.ts`. Movement, HUD state,
  layout switching and the visible zoom surface cross this seam.
- **`src/zoom.ts`**: the fit-height zoom/pan controller; it reports each level so the reader can
  swap in the original image once the served copy would be upscaled.
- **`src/site.ts`**: domains, display name, owned page paths, document-title joining, and the one
  builder for site page and per-gallery popup URLs. **`src/project.ts`**: the repository and
  issue-chooser URLs the bundle header and settings panel share.
- **`src/types.ts`**: the shared data types (`PageData`, `GalleryData`, `UserSettings`, gallery
  API config). **`src/guards.ts`** and **`src/strings.ts`** hold the shape guards and string
  primitives (page-number input parsing included) shared below the UI so storage, parsers and
  tag normalization fold alike.
  **`src/diagnostics.ts`** assembles the settings-page diagnostics block.
- **`src/parse/`**: HTML in, domain data out; functions take the URL they need and parsed pages
  carry it. `viewer`, `gallery` (with `gallery-comments` for comment parsing), `gallery-torrents`,
  `list`, `favorites`, `toplist`, `archive`, `torrents`, `home`, `news`, `my-tags`, `uconfig`,
  `query` (search/tag serialization and the category table), `pager`, `helpers` (shared cell
  parsing and the http(s)-gated `anchorHref` every parsed link passes through), `classify`
  (login-wall and 404 document checks), `sanity` (the required per-route native-fallback gate),
  `errors` (`ParseMismatchError`; the shell already knows the route, so the error carries only
  the reason), shared title parsing, and `url` (ungated `safeUrl`, gallery identity/href helpers,
  the `gid`/token query).
- **`src/data/`**: `library` (one record per gallery: reading position, first-seen stamp and
  read-later queue stamp; the parsed store is cached after the first read, writes keep the cache
  in memory, a refused write drops the cache so the next read re-reads storage, and another tab's
  write replaces it via the store subscription; `rememberGalleries` batches one listing render
  into a single write, finished galleries leave Continue reading, and `mergeLibraryEntries`
  folds a backup's records field-group by field-group, and carries the Watched listing's
  last-visit stamp behind its New badges), `favorites` (folder cache, add/remove, bulk delete/move), `gallery-actions`
  (rating, tag and comment votes, comment posts and edits, against the JSON API parsed from the
  page's inline config), `archive` (the chooser POST; it spends GP only for an enabled option
  with a known price), `gallery-torrents` (details and personalized links), `list-filters`,
  `list-date` (the app-owned posted-date range, date cursor and seek-cursor hrefs),
  `my-tags` (set save/rename, watch/hide/colour/weight, add), `search-history` (with a backup
  merge), and `quick-tags` (with a backup merge).
  The gallery and My Tags mutations share the `JsonPost` transport type from `transport/http`.
  After a gallery mutation, one fresh gallery fetch feeds the tag and comment
  sections; they never load the page themselves.
- **`src/tags/`**: `model` (the search-expression grammar, toggling, the `TagSign` type, key
  cleaning), `tag-data` (both remote assets end to end: the mirror hosts, fetch policy with its
  compressed and decompressed size caps, and refresh cadence; the one shared cache policy for a
  remotely downloaded value: freshness from stored time, retry window, single-flight downloads,
  cross-tab replacement; the compact index build and its popularity attachment, rebinding in place
  when counts refresh; and the generated core decoded in-module as the synchronous fallback),
  `core-vocabulary` (generated plain text from `assets/`), `usage` (picked-tag memory and
  confirmed prefix completions, both cached, pruned and persisted), `suggest` (ranking, with its
  language-alias and maintenance-tag tables; usage ids resolve by binary search over the
  key-sorted namespace arrays; `exportTagLearning`/`mergeTagLearning` carry the stores across
  browsers in a backup). One `text-codec` serves both remote assets: gzipped text with a
  `built=`/`source=` header; counts join by exact namespace+key identity. Cache freshness runs
  from when an asset was stored, judged against the fixed seven-day TTL; the header's `built=`
  time stays inside the value as an informational stamp, so an asset the mirror has not rebuilt
  still trusts for a week.
  `scripts/update-tag-index.ts` and `update-tag-counts.ts` regenerate the remote assets (an
  upstream-unchanged body keeps its `built=` stamp, so the weekly run stays quiet);
  `update-core-vocabulary.ts` regenerates the core and verifies with `--check`;
  `publish-data.ts` lands a scheduled refresh through a pull request. [Development](DEVELOPMENT.md#tag-data-refresh)
  covers the token, the branch protection rule behind it, and the merge steps.
- **`src/search-draft.ts`**: the tab-scoped committed query and free-text draft shared by the
  list, gallery and top bar, persisted in session storage. Typing, tag clicks and chip edits
  change only the draft; submitting commits it.
- **`src/store.ts`**: one persistence seam over userscript value and session storage: a strict
  versioned `{version, values}` envelope, a `decode` normalizer per store, record removal, and
  one failure channel (`onStorageFailure`) the shell reports. `subscribeExternal` decodes another
  tab's write through the same envelope (the GM adapter watches with
  `GM_addValueChangeListener` and drops local echoes), which settings, the library cache, tag
  snapshots and tag usage subscribe to; tests use the in-memory
  `testStorage` helper in `test/setup.ts`. **`src/storage-keys.ts`** is the one table of every
  `eh:*` storage key string.
- **`src/emitter.ts`**: one listener seam (`subscribe`/`emit`) behind every in-app change.
- **`src/session.ts`**: the signed-in session (member id, login check); the one reader of the
  account cookie.
- **`src/settings-schema.ts`**: the single declaration of every scalar preference (default,
  control, bounds, hint); the store, panel, validation and import/export derive from it.
  **`src/keymap-schema.ts`** declares every bindable action with the view it fires in and its
  factory defaults, plus the one key normalization (modifiers and combinations rejected) that stored
  salvage, capture and import share. A key may serve two actions only when no view handles both,
  which is what lets `F` toggle fit-height in the reader and open the reader from a gallery; `src/settings.ts` tests a keyboard event against the current bindings
  (`isKey`).
- **`src/log.ts` / `src/menu.ts`**: debug logging and the userscript-menu commands (toggles,
  keymap reset, tag-data refresh/clear).
- **`src/views/`**: `viewer`, `gallery`, `gallery-torrents`, `archive`, `list`, `favorites`,
  `toplist`, `torrents`, `home`, `news`, `my-tags` and `settings` render modules, composed from
  smaller owners (`context` for the shell contract, `favorites-selection`, and the `viewer-*` parts:
  `viewer-shell` for the shell's element contract, ids, lookup and icon seeding, `viewer-keys` for
  the keyboard, `viewer-gestures` for pointer input, `viewer-hud`, `viewer-slideshow` and
  `viewer-strip`; the `my-tags-*` parts: `my-tags-tagset`, `my-tags-fields`, `my-tags-panels`). The gallery composes `src/ui/gallery-tag-row.ts` for tags and keeps the
  header, grid and paging; its pager adds first/last links and a go-to-page field to the shared
  pager in both modes, the page keys turn a thumbnail page from anywhere in the grid (keeping the
  reader's place) and open the reader on the saved page, and infinite mode adds fixed side arrows that scroll to the top and bottom
  of the appended grid; leaving the reader anchors its next mount on that page's thumbnail
  block (`gallery-anchor-landing.ts` over the `src/gallery-anchor.ts` pending anchor): an
  adjacent block appends sequentially in infinite mode, a distant one is fetched target-first and
  backfilled ahead of it, and paged mode replaces to the block's address. My Home renders each titled stats box as prose, fact rows and links;
  account-mutating forms stay on the native page.
- **`src/view-mode.ts`**: the one owner of body view-mode classes. Per-view CSS variables are set
  by the views that need them.
- **`src/ui/`**: DOM helpers (`dom`: `el`, the non-submitting `buttonEl`, inputs, icons, `countText`
  and `plural`, `factRow`, `openPopup`, `copyText`); top bar (`topbar`) and site tabs (`site-nav`:
  owned tabs stay internal, everything else is a plain link); the popover primitive (`popover`)
  every panel uses (top-layer placement, a dismissal stack that closes only the top panel,
  focus return, abort-signal teardown), tag combobox (`tag-combobox`, with its `tag-combobox-panel`
  portal and `tag-combobox-render` rows) included; login gate (`login-gate`); filter chips
  (`search-chips`); quick-tag buttons and editor (`quick-tags-editor`); the `card-facts` rows every
  result surface shares; favorite popover and state (`favmenu-panel` over `favorite-state`, with the
  `favmenu` star); gallery tag row/rating/comments/tag menu (`gallery-rating`'s half-star targets,
  `gallery-tag-menu`, the `stars` glyph pair); the secondary-action menu (`action-menu`) opened from
  its button, a right-click or the menu key; the pending-action protocol (`pending-action`:
  in-flight guard, busy marking, result/error paint, focus restore) behind archive downloads,
  torrent details, comment and rating actions, the tag menu and favorites bulk actions;
  banner/toast (`banner`, `toast`); result-card assembly (`result-card` over `cover-image` and the
  `card-grid` columns; resume and finished states, progress clearing, the read-later toggle, the New
  badge, and hover/focus warming through the view context's `warm`);
  form-control (`form-controls`) and live-region (`live-region`) helpers; the sign-presentation
  table (`sign-presentation`) every chip, menu and tooltip consumes; the settings draft
  (`settings-draft`) with its shared field markup (`settings-field`) and panel binding
  (`settings-panel`), the settings file's validation (`settings-io.ts`), and
  the full-profile backup's file shape, parse and collect/merge (`backup.ts`, over each data
  module's own export/merge); shared pager and paged region in `infinite-scroll` (append registry,
  pager/sentinel swap, per-view infinite-scroll settings, and the handle a view drives to append
  on demand, including named-page fetches for seeks; a fetch never says where its page goes, so
  the view places it by the page's own order, which puts a backfilled page ahead of the later
  block it belongs before); `page-cursor` (sequential fetching with the
  chain recomputed around out-of-order page fetches, seen-key dedupe, visited-URL loop
  detection) under infinite scroll and continuous reading; one page-key handler (`page-keys`)
  shared by the gallery and the feeds, which turns a page with the reader's own bindings and opens
  the reader from a gallery;
  empty/error panel (`state-panel`); sticky chrome measurer (`sticky`); jump row (`jump-row`); the
  rAF coalescing seam (`frame`); the listing header and page scaffold (`page-scaffold`); the
  reader's prefetch strip (`prefetch-strip`) and
  thumbnail rail (`thumb-rail`: the thumb page the `page-jump` cache has loaded only, beside the strip; it
  fetches nothing itself; the reader mount warms the first thumb page at background priority
  through the same page-jump fetch, so the rail appears without a jump and stays hidden if
  that warm fails; gallery and rail tiles share the one `thumb-tile` builder, the gallery
  deferring sprite paint to its viewport observer and the rail painting immediately at its
  fixed width, and the gallery's own cells skip offscreen layout and paint
  (`content-visibility: auto`, sized from each sprite's aspect so a skipped cell keeps close to
  its real height, which trades find-in-page reveal and an exact `scrollHeight` for the paint
  saving; scoped to `.thumb-grid`, since the rail lays its tiles out for real);
  scroll restoration (`scroll-restore` over the `anchor` placement maths, semantic anchors taken by
  feed/gallery views, resolved against the remount, with the pixel position as fallback, and cached
  appends drained in one pass); the shared fixed side-arrow rail (`scroll-nav`) both infinite views mount; append-stable
  card grid (`card-grid`); view scaling (`view-scale`); the Continue-reading popover
  (`continue-reading`).
- **`src/tailwind.css` / `src/app.css`**: Tailwind v4 theme and utilities, shared components, and
  one stylesheet per feature (the import list in `src/tailwind.css` is the inventory). Shared
  recipes (interactive boxes, ghost icon buttons, tab/filter active treatment, section
  labels, scrolling-row fade, settings rows/fields, status lines) live in `app.css`; a feature
  sheet adds only its differences. Components get utilities from `@apply`. Class scanning is
  explicit and limited to `src/` TypeScript and HTML (the generated tag vocabulary excluded), so
  utility-shaped words in tests, docs and tag data emit nothing; words inside `src/` still emit
  standalone utilities. The size budget in
  [Development](DEVELOPMENT.md#build-and-dev-server) bounds what the scan adds.
- **`src/style.css`**: the reader sheet, compiled into the one app bundle in the final `reader`
  layer (declared last in `src/tailwind.css`), so layer order makes the reader outrank app
  components and utilities and the shell injects a single sheet (see `src/ui/styles.ts`).
  `test/ui/style-layer.test.ts` pins that wiring. Reader selectors stay viewer-scoped (`#id`,
  `body.<state>`, `html:has(…)`, or a `reader-`/`hud-`/`img-error-`/`page-nav-` class) by
  convention; the forced-colors block at the end of the sheet is the deliberate exception, using
  global app selectors because it must outrank every rule it overrides. Elements the reader hides
  with `hidden` are re-asserted by an explicit `display: none !important` list, so no sheet rule
  can silently un-hide one.

- **`src/assets.d.ts` / `src/shell.html`**: text-module declarations for `*.css` and
  `*/shell.html`. `shell.html` is the reader markup that `src/views/viewer-shell.ts` contracts.

Size budgets are enforced by `scripts/check-bundle-size.ts` after the build. The bundle stays
within 1024 KiB raw and 256 KiB gzipped. Part ceilings: compiled app CSS 140 KiB, the viewer
sheet (`src/style.css`) 27 KiB (27,648 bytes), and the embedded vocabulary
(`src/tags/core-vocabulary.ts`) 56 KiB.

## Domain vocabulary

Terms name the pages the script owns and the data each parser returns.

- **Gallery**: `/g/<gid>/<token>/`, parsed by `parseGalleryPage` into `GalleryData`.
- **Viewer**: `/s/<hash>/<gid>-<n>`, parsed into `PageData` (one image page; its URL keys the
  page cache) and mounted by the viewer view. **Original image**: the un-resized file behind
  "Download original" (`PageData.originalHref`), fetched lazily on deep zoom.
- **List**: a search, category, tag or uploader results page, parsed into `ListPageData`. The
  Popular and Watched paths ride this route with a scope (`search`, `popular`, `watched`,
  `uploader`).
- **Favorites page**: `/favorites.php` (`FavoritesPage`), distinct from a **favorite folder**:
  one of ten named slots on an account (`FAVORITE_SLOTS`). A **favorite mark** is the folder name
  and colour the site paints on a favorited result, rendered as a folder-coloured inset bar.
- **Toplist**: `/toplist.php`, the ranked overview or one `?tl=` category (`ToplistPage`). The
  tab is hidden on ExHentai; the route stays owned when visited directly.
- **Torrent index**: `/torrents.php` (`TorrentPage`, with `status`/`mine` filters).
  **Gallery torrents**: `/gallerytorrents.php?gid=<id>&t=<token>` (`GalleryTorrentsPage`); details
  read the site's POST result into `TorrentInfo`.
- **My Tags**: `/mytags` (`MyTagsPage`): per-tag watch/hide, colour and weight plus the add/edit
  form; mutations live in the `my-tags` data module.
- **Posted-date range**: the app-owned `eh_since`/`eh_until` bound on a listing URL. The list
  route rewrites a cold address to the site's date cursor (`seek`), bounds page one and the
  append feed client-side, and stops paging once a page crosses `since`; counts are approximate.
- **Uconfig**: `/uconfig.php` (`UconfigSection[]`); saving posts every parsed field back with the
  changed values applied, so fields the script does not know survive the round trip.
- **Route**: an owned URL classified by `parseRoute`; everything else is native. **Search term**:
  one whitespace-separated piece of `f_search`, optionally signed (`-`/`~`), namespaced
  (`female:`), quoted, and exact (`$`).
- **Tag index**: the compact namespace/key vocabulary behind suggestions. The bundle embeds a
  generated core of 1,571 popular tags; the full gzipped text index (`assets/tag-index.txt.gz`,
  231,074 bytes) downloads at idle after the first owned page renders, replaces the core, and
  refreshes weekly. **Tag counts**: the cached gallery-frequency snapshot
  (`assets/tag-counts.txt.gz`, 21,383 bytes) that ranks popular tags ahead of rare matches; the
  core embeds the counts of its selected tags, so first-run ranking matches the full index.
- **Search draft**: the tab's committed query plus the free text being edited, kept across list,
  gallery and reloads in session storage.
