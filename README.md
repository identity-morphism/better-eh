<div align="center">

# Better EH

Better EH is a userscript for `e-hentai.org` and `exhentai.org`. It replaces the listing, gallery,
reader, favorites, My Home, toplist, torrent index, gallery torrents, My Tags, archive chooser, news and
settings pages with one interface that
does not reload the document when you move between those pages. Pages outside that list stay
native, and `?eh_native=1` returns any replaced page to the site's own version.

[![CI](https://github.com/identity-morphism/better-eh/actions/workflows/ci.yml/badge.svg)](https://github.com/identity-morphism/better-eh/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/identity-morphism/better-eh)](https://github.com/identity-morphism/better-eh/releases/latest)
[![License: MIT](https://img.shields.io/github/license/identity-morphism/better-eh)](LICENSE)
[![Sleazy Fork](https://img.shields.io/badge/Sleazy%20Fork-606064-blue)](https://sleazyfork.org/en/scripts/606064-better-eh)

[Install from the latest GitHub Release](https://github.com/identity-morphism/better-eh/releases/latest/download/better-eh.user.js)
· [Install from Sleazy Fork](https://sleazyfork.org/en/scripts/606064-better-eh)
· [Screenshots](#screenshots) · [Controls](#controls) · [Development](#development)

![Search results with demo data](docs/screenshots/browse.webp)

<sub>Screenshots use Pepper&amp;Carrot demo data by David Revoy (CC BY 4.0).</sub>

</div>

## Install

1. Install a userscript manager, such as [Violentmonkey](https://violentmonkey.github.io/).
2. Install Better EH from the [latest GitHub Release](https://github.com/identity-morphism/better-eh/releases/latest/download/better-eh.user.js)
   or from [Sleazy Fork](https://sleazyfork.org/en/scripts/606064-better-eh).
3. Open `e-hentai.org` or `exhentai.org` and sign in.

Your userscript manager checks the latest release for updates. The bundle is a release artifact.
Do not commit `dist/`.

> To load the site's own page, add `?eh_native=1` to the address of any replaced page.

## Features

| Page              | What changes                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browse            | The grid uses each gallery's own thumbnail size. Cards show the category, rating, date, page count and favorite mark. Filters and category chips are remembered between visits, and infinite scroll is available per view. Galleries first seen since your last visit get a `New` badge on the Watched listing.                                                                                                                                |
| Search and tags   | The search field completes tag names within a namespace. Ranking uses tag popularity and tags you have picked before. It handles quoted terms, exact matches with `$`, signed terms with `-` and `~`, and the `f:` and `a:` aliases. Typing word initials works too. `bb` completes `big breasts`. Click a tag on a gallery page to add it to the search. `Alt`+click excludes it.                                                             |
| Gallery           | The title hierarchy is redrawn and tags are grouped by namespace. You can rate a gallery, edit your comments in place, and add notes to favorite folders. The archive chooser lists sizes and GP prices, and an enabled free or known-price option downloads in the app. The gallery links to its torrent list on a separate page.                                                                                                             |
| Reader            | The reader has single page, two page spread and continuous scroll modes. Fit-height supports zoom and pan. Natural width scrolls. Reading direction can run right to left. Nearby pages are prefetched. The default depth is two pages each way until a turn settles, then two pages in the turn direction only. A slideshow option advances on a timer and holds a wake lock while it runs. The reader resumes at your last page for 30 days. |
| Continue reading  | A Queue toggle on cards and on gallery pages adds a gallery to the reading queue in the Continue panel. A gallery read to its last page shows as finished on its card and leaves the Continue panel.                                                                                                                                                                                                                                           |
| Account pages     | My Home, favorites, toplists, the torrent index, gallery torrents, My Tags, `/uconfig.php`, the archive chooser and `/news.php` render in the app. Favorite folders support search, notes, ordering, and bulk move or delete. My Tags edits your tag sets.                                                                                                                                                                                     |
| Input and display | Actions are reachable by keyboard. Dialogs manage focus and return it when they close. Forced colors and reduced motion are honored. Coarse pointers get larger touch targets. The browser smoke test runs axe with the WCAG A and AA rules. A control that fails a name, contrast or landmark check fails CI.                                                                                                                                 |
| Loading and sync  | Loads run at set priorities and results are cached. Settings, reading positions and tag learning sync between tabs without a reload. When the site rate limits a page load, a banner says so and queued background work is dropped. On Save-Data and 2G connections the tag download at boot and prefetch are skipped unless you turn that gate off.                                                                                           |

<details>
<summary>More detail on the items above</summary>

Paged listings use one sticky header, one pager and one empty/error panel. The reader and the archive chooser have no pager. The browser back and forward buttons restore each history entry's position by its anchored item
where the view provides one (feed cards, gallery thumbnails), falling back to the saved pixel
position; appended pages the app already fetched this session restore from cache in one pass. The site's seek and jump control stays on listings, and the listing shows a result count. The `eh_since` and `eh_until` date range belongs to this app. It narrows results in the browser, so counts from a date range are approximate.

Resting the pointer or focus on a browse card warms that gallery in the background. Opening the card then uses the warmed copy. Infinite scroll is per view and stays off until you enable it in settings.

A quick tag click toggles its whole expression in the search. A search chip click removes the term, and right-clicking a chip picks its sign. Category chips toggle categories on and off. Tag suggestions come from the embedded core vocabulary first. Gallery counts appear once the popularity data has downloaded. `Ctrl`/`Cmd` + `K` focuses the search field.

Leaving the reader returns you to the gallery thumbnails around the page you left. With gallery infinite scroll on, an adjacent thumbnail page is appended to reach it; a distant one is fetched directly and the pages before it are backfilled in its place. With it off, the gallery address is replaced with the thumbnail page that holds the page.

Gallery tags carry actions and My Tags marks. Thumbnails use the site's sprite grid. The pager
above them has First, Previous, Next and Last buttons and a page field that goes to any thumbnail
page. With gallery infinite scroll on, up and down arrows fixed at the right edge jump to the top
and bottom of the appended thumbnails.

The torrent index filters by status and by your own torrents, and it sorts. `/archiver.php`, `/gallerytorrents.php` and `/news.php` also render in the app.

Prefetch pauses while the tab is hidden. With the thumbnail bar shown, a coloured line under each nearby page's thumbnail gives its image state. The bar is off by default. A loading panel covers the wait if the visible image has not arrived after 150 ms. A failed image retries with `nl` up to the retry setting (four by default). At a deep zoom level the reader falls back to the original file. The slideshow skips pages whose images fail, except at the last page, where the error panel stays. Switching layout keeps the current page on screen.

A rate limit notice on a page purges queued speculative work. Prefetch stays paused until a foreground request succeeds again. A signed out visit to a page that needs an account shows a login prompt.

The settings panel has a keybinding editor. It also exports a JSON backup holding your settings, library, quick tags, search history and tag learning. Settings are stored in your browser.

</details>

## Screenshots

| Gallery                                                             | Reader                                              |
| ------------------------------------------------------------------- | --------------------------------------------------- |
| ![Gallery header and thumbnail grid](docs/screenshots/gallery.webp) | ![Full-screen reader](docs/screenshots/reader.webp) |

Tag suggestions completing an artist namespace query:

![Tag suggestions completing an artist namespace query](docs/screenshots/tags.webp)

## Controls

Press `?` in the reader to list the shortcuts there.

| Key                                                          | Action                            |
| ------------------------------------------------------------ | --------------------------------- |
| `→` / `D` · `←` / `A`                                        | Next / previous page              |
| `F`                                                          | Toggle fit-height / natural-width |
| `T`                                                          | Show or hide page thumbnails      |
| `M`                                                          | Switch page layout                |
| `J` / `K` (result lists)                                     | Select next / previous result     |
| `Ctrl`/`Cmd` + `+`/`-`, `Ctrl` + scroll · `Ctrl`/`Cmd` + `0` | Zoom in/out · Reset zoom          |
| `G` · `Home` / `End`                                         | Go to page · First / last page    |
| `Q` / `Esc`                                                  | Return to gallery                 |
| `F` (in a gallery)                                           | Open or resume the reader         |
| `D` / `→` · `A` / `←` (in a gallery or feed)                 | Next / previous page of results   |
| `Ctrl`/`Cmd` + `K`                                           | Focus search                      |

<details>
<summary>All reader keys, clicks and search keys</summary>

| Key                         | Action                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| `↓` / `S` · `↑` / `W`       | Scroll or pan down/up (see note below)                                                                 |
| `Space` · `Shift` + `Space` | Scroll ¾ screen forward/back (pan when zoomed)                                                         |
| `R`                         | Reload current image                                                                                   |
| `?`                         | List reader shortcuts                                                                                  |
| Click left 30% / right 30%  | Previous / next page in single and spread modes (swapped in RTL; continuous mode splits at the middle) |
| Click middle 40%            | Pin/unpin HUD and page buttons; a tap shows or hides them                                              |
| Swipes, chevron buttons     | Turn pages                                                                                             |

`↓`/`↑` (and `W`/`S`) scroll in natural-width and continuous modes. They pan the image when zoomed in fit-height. In fit-height single or spread mode at 1× they do nothing. `Esc` closes the help panel first when it is open. Zoom in and out need fit-height mode, so press `F` first if needed. Reset zoom works in any mode. In a gallery or a result feed, `D`/`→` and `A`/`←` turn pages from anywhere in the grid, and `F`
opens or resumes the reader there. Those are the reader's own bindings, so one keymap covers both;
`F` keeps toggling fit-height once you are in the reader, because the two actions never share a
view. The letter, arrow, `?`, `Home`, `End`, `Q` and `Esc` keys can be rebound in settings. `Space`, `Shift`+`Space` and the `Ctrl`/`Cmd` zoom keys are fixed.

In the search field, `ArrowDown`/`ArrowUp`, `Home`/`End` and `PageUp`/`PageDown` move through suggestions. `ArrowLeft`/`ArrowRight` do not move. `Enter` applies a suggestion or submits the search. `Tab` and `Esc` close the suggestions. Holding `Ctrl`/`Cmd` while choosing a suggestion inserts an exclusion.

</details>

## Development

Requires [Bun](https://bun.sh/). `bun install` fetches the pinned toolchain.

```bash
bun run dev         # watch, rebuild and serve on :8080
bun run check       # format, lint, type check and audit
bun run test        # fixture tests, one isolated global per file
bun run release patch --push
```

[Development](docs/DEVELOPMENT.md) covers the browser smoke gate, releases and debugging.
[Architecture](docs/ARCHITECTURE.md) maps the modules.

Tag suggestions start from an embedded core. The full index downloads in the background after the first owned page renders. Search works before either download finishes.

## Known limits

- `/lofi/` and `/mpv/` stay native. Neither address space has an owned route.
- My Home is read only. Quota unlock and resetting the personalized torrent key open the native page. An archive option with a free or known GP price downloads in the app when the site enables it. Options with unknown prices or insufficient GP stay disabled in the app.
- Toplists are an e-hentai.org feature. ExHentai answers `/toplist.php` with a 404, so the tab is hidden there.
- Gallery report and petition actions link to the site's own pages.
- Tag data. The embedded core holds 1,571 popular tags, about 52 KiB of plain text source. The full gzipped text index is about 226 KiB. It downloads at idle after the first owned page renders, replaces the core, and is cached for a week. Popularity data is about 21 KiB gzipped, fetched separately and cached for a week. A failed download leaves the core in place, so less common tags stay missing until a retry succeeds.
- In the reader, the layout button (or `M`) changes page layout, direction and fit. With a mouse, each group of controls shows only when the pointer is near its edge of the window. The thumbnail bar's arrows browse other thumbnail pages, hovering a thumbnail enlarges it, and with the bar hidden the page counter reports how many following pages are ready.
- The reader has a numeric page jump with `G` or by clicking the counter, and a thumbnail bar above the page counter that `T` or its button shows and hides. The bar is off by default and the choice is remembered. It shows the gallery thumbnail page holding the current page, fetched in the background when the bar needs it and cached for the tab session, and its arrows load the neighbouring ones. A viewer document carries links for the current page only, so resolving a page number or filling the bar always goes through the gallery's thumbnail pages. If that fetch fails, the bar stays as it was until a page turn or jump retries. Gallery thumbnails are the full visual jump surface.
- Dark theme only. Every token compiles from one palette. A light or system theme would need a second token set, with its own forced colors and contrast audits.
- Site HTML changes can break the parsers. The native page is available through `?eh_native=1`.

## Contributing

Bug reports and feature requests go through the
[issue templates](https://github.com/identity-morphism/better-eh/issues/new/choose).
[Development](docs/DEVELOPMENT.md) has the local checks, fixture rules, reporting guidance and
the release detail. Report security problems through
[advisories](https://github.com/identity-morphism/better-eh/security/advisories/new), not as an issue.
Strip session values from logs and screenshots before posting.

## Data attribution

Namespace and tag names come from EhTagTranslation. The source is the
[EhTagTranslation/Database](https://github.com/EhTagTranslation/Database) repository, through its
[DatabaseReleases](https://github.com/EhTagTranslation/DatabaseReleases) artifact. This project
redistributes only the compact gzipped key list (`assets/tag-index.txt.gz`).

Gallery popularity counts come from
[mokurin000/e-hentai-tag-count](https://github.com/mokurin000/e-hentai-tag-count), reduced to the
compact `assets/tag-counts.txt.gz` snapshot.

The README screenshots use cover art and pages from
[Pepper&Carrot](https://www.peppercarrot.com/) by David Revoy, licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The derived assets remain governed by their upstream licenses and redistribution terms. The
Pepper&Carrot art remains © David Revoy under CC BY 4.0.

## License

MIT. See [LICENSE](LICENSE).
