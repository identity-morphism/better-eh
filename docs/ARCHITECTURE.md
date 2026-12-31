# Architecture

A map: which module owns a concern. How a module works is written in its own comments, what the
user sees is in the [README](../README.md), and checks, releases and storage are in
[Development](DEVELOPMENT.md).

A load flows from `main.ts` to `app-shell.ts`, through `router.ts` and the route table in
`routes/`, to a view in `views/`. Views get data from `parse/` through `transport/`. Paths below
are under `src/`.

## Shell and routing

- `main.ts`: entry point and window error listeners.
- `app-shell.ts`: boot, navigation, popstate, error rendering and the page-advance slot.
- `view-lifecycle.ts`: the one mount and teardown sequence.
- `view-mode.ts`: body view-mode classes.
- `router.ts`: route parsing and link interception.
- `routes/`: `identity` (path tables), `types` (`Route`, `RouteView`), `index` (the route table).
- `site.ts` (domains, owned paths, URL builders), `project.ts` (repository URLs),
  `site-ads.ts` (strips the site's ad loader).

## Loading and data

- `transport/`: `queue` (priority scheduler), `http` (POST helpers, response classification),
  `loader` (the one page loader and `DOMParser` seam), `lru`, `errors`, `connection`
  (Save-Data and link quality).
- `fetch/`: image warming only: `image-cache`, `images`, `prefetch`.
- `parse/`: HTML in, typed data out. One parser per page: `viewer`, `gallery`,
  `gallery-comments`, `gallery-torrents`, `list`, `favorites`, `toplist`, `archive`, `torrents`,
  `home`, `news`, `my-tags`, `uconfig`. Shared: `query`, `pager`, `helpers`, `title`, `url`,
  `classify` (login wall, 404), `sanity` (the native-fallback gate), `errors`.
- `data/`: reads and writes beyond page loads: `library`, `favorites`, `gallery-actions`,
  `gallery-torrents`, `archive`, `my-tags`, `list-filters`, `list-date`, `search-history`,
  `quick-tags`.
- `tags/`: `model` (search grammar), `tag-data` (remote assets and their cache), `text-codec`,
  `core-vocabulary` (generated), `usage`, `suggest`.

## State

- `store.ts` (the persistence seam) and `storage-keys.ts` (every `eh:*` key).
- `settings-schema.ts`, `keymap-schema.ts`, `settings.ts`.
- `session.ts` (the one reader of the account cookie), `search-draft.ts`, `emitter.ts`.
- `gallery-anchor.ts`: where the next gallery mount should land.
- `types.ts`, `guards.ts`, `strings.ts`: shared types and primitives.
- `log.ts`, `menu.ts` (userscript-menu commands), `diagnostics.ts`.

## Reader

- `views/viewer.ts` mounts it from these parts: `viewer-shell` (element contract for
  `shell.html`), `viewer-chrome` (which controls show), `viewer-gestures` (pointer input),
  `viewer-keys`, `viewer-hud`, `viewer-layout` (layout menu), `viewer-slideshow`.
- `reader-navigation.ts` picks one adapter per reader mode: `reader-navigation-adapters.ts`
  (single, spread) or `reader-continuous.ts`. `reader-mode.ts` holds click and swipe intents.
- `page-image.ts` (image display and retry), `zoom.ts` (fit-height zoom and pan).

## Views

`views/` holds one render module per owned page: `gallery` (with `gallery-anchor-landing`),
`gallery-torrents`, `archive`, `list`, `favorites` (with `favorites-selection`), `toplist`,
`torrents`, `home`, `news`, `my-tags` (with `my-tags-tagset`, `my-tags-fields`,
`my-tags-panels`), `settings`. `context` is their contract with the shell.

## UI components

All under `ui/`.

- Chrome and primitives: `dom`, `topbar`, `site-nav`, `popover`, `action-menu`, `pending-action`,
  `banner`, `toast`, `live-region`, `form-controls`, `state-panel`, `login-gate`,
  `page-scaffold`, `frame`, `sticky`, `styles`, `title`.
- Search: `tag-combobox` (`tag-combobox-panel`, `tag-combobox-render`), `search-chips`,
  `search-history`, `quick-tags`, `quick-tags-editor`, `sign-presentation`.
- Results: `result-card`, `card-facts`, `card-grid`, `cover-image`, `view-scale`,
  `continue-reading`.
- Favorites: `favmenu`, `favmenu-panel`, `favorite-state`.
- Gallery: `gallery-tag-row`, `gallery-tag-menu`, `gallery-rating`, `gallery-comments`, `stars`,
  `thumb-tile`.
- Paging and scroll: `pager`, `infinite-scroll`, `page-cursor`, `page-keys`, `page-jump`,
  `thumb-rail`, `jump-row`, `scroll-restore`, `scroll-nav`, `anchor`.
- Settings: `settings-draft`, `settings-field`, `settings-panel`, `settings-io`, `backup`.

## Stylesheets

- `tailwind.css` is the inventory: it imports `app.css` (shared recipes), one sheet per feature,
  and `style.css` last.
- `style.css` is the reader sheet, in the final `reader` layer so it outranks app rules. Keep its
  selectors viewer-scoped; the forced-colors block is the exception. `test/ui/style-layer.test.ts`
  pins the layering.
- Tailwind scans only `src/` TypeScript and HTML, so a utility-shaped word there emits CSS.
- `assets.d.ts` declares the text-module imports.

## Domain vocabulary

- **Gallery**: `/g/<gid>/<token>/`, parsed into `GalleryData`.
- **Viewer**: `/s/<hash>/<gid>-<n>`, one image page (`PageData`). Its **original image** is the
  un-resized file behind "Download original".
- **List**: search, category, tag and uploader results (`ListPageData`), with a scope of
  `search`, `popular`, `watched` or `uploader`.
- **Favorites page** (`/favorites.php`) versus **favorite folder** (one of ten account slots)
  versus **favorite mark** (the folder name and colour painted on a result).
- **Torrent index** (`/torrents.php`) versus **gallery torrents** (`/gallerytorrents.php`).
- **My Tags** (`/mytags`): per-tag watch or hide, colour and weight.
- **Uconfig** (`/uconfig.php`): saving posts every parsed field back, so fields the script does
  not know survive.
- **Route**: an owned URL from `parseRoute`; everything else is native.
- **Search term**: one piece of `f_search`, optionally signed (`-`, `~`), namespaced, quoted or
  exact (`$`).
- **Posted-date range**: the app's own `eh_since` and `eh_until`, applied through the site's date
  cursor and in the browser.
- **Tag index** and **tag counts**: the suggestion vocabulary and its gallery frequencies. An
  embedded core covers both until the full assets download.
- **Search draft**: the tab's committed query plus the text being edited.
