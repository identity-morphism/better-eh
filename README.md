<div align="center">

<img src="assets/icon.svg" width="128" height="128" alt="">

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

| Page             | What changes                                                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browse           | A cover grid using each gallery's own thumbnail size, with remembered filters, optional infinite scroll, a posted-date range and `New` badges on Watched.                                                 |
| Search and tags  | Tag suggestions complete names inside a namespace, ranked by popularity and your past picks. Initials work (`bb` completes `big breasts`). Click a gallery tag to search for it; `Alt`+click excludes it. |
| Gallery          | Grouped tags, rating, comment editing, favorite notes, torrents, and an archive chooser that downloads free or known-price options in the app.                                                            |
| Reader           | Single page, spread or continuous, left or right to left, with zoom, prefetch, a slideshow and a thumbnail bar.                                                                                           |
| Continue reading | The reader resumes at your last page for 30 days. A Queue toggle keeps galleries to read later.                                                                                                           |
| Account pages    | My Home (read only), favorites with search, ordering and bulk actions, toplists, torrents, My Tags, settings and news.                                                                                    |
| Settings         | Editable key bindings and a JSON backup of settings, library, quick tags, search history and tag learning. Everything stays in your browser and syncs between tabs.                                       |
| Accessibility    | Keyboard access, managed dialog focus, forced colors, reduced motion and larger touch targets. CI runs axe with the WCAG A and AA rules.                                                                  |

A date range narrows results in the browser, so its counts are approximate. On a rate limit a banner
says so and background loading stops. On Save-Data and 2G connections prefetch and the tag download
are skipped unless you turn that gate off.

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

A key press other than `Tab` shows only the bottom controls and leaves a hidden cursor hidden. A pinned HUD stays pinned across page turns.

`↓`/`↑` (and `W`/`S`) scroll in natural-width and continuous modes. They pan the image when zoomed in fit-height. In fit-height single or spread mode at 1× they do nothing. `Esc` closes the help panel first when it is open. Zoom in and out need fit-height mode, so press `F` first if needed. Reset zoom works in any mode. In a gallery or a result feed, `D`/`→` and `A`/`←` turn pages from anywhere in the grid, and `F` opens or resumes the reader there. Those are the reader's own bindings, so one keymap covers both;
`F` keeps toggling fit-height once you are in the reader, because the two actions never share a
view. The letter, arrow, `?`, `Home`, `End`, `Q` and `Esc` keys can be rebound in settings. `Space`, `Shift`+`Space` and the `Ctrl`/`Cmd` zoom keys are fixed.

With a mouse, each group of reader controls shows only when the pointer is near its edge of the
window. Hovering a thumbnail in the bar enlarges it, and its arrows browse neighbouring thumbnail
pages. With the bar off, the page counter reports how many following pages are ready.

In the search field, `ArrowDown`/`ArrowUp`, `Home`/`End` and `PageUp`/`PageDown` move through suggestions. `ArrowLeft`/`ArrowRight` do not move. `Enter` applies a suggestion or submits the search. `Tab` and `Esc` close the suggestions. Holding `Ctrl`/`Cmd` while choosing a suggestion inserts an exclusion.

</details>

## Development

Requires [Bun](https://bun.sh/). `bun install` fetches the pinned toolchain.

```bash
bun run dev         # watch, rebuild and serve on :8080
bun run check       # format, lint, type check and doc coverage
bun run test        # fixture tests, one isolated global per file
bun run release patch --push
```

[Development](docs/DEVELOPMENT.md) covers the browser smoke gate, releases and debugging.
[Architecture](docs/ARCHITECTURE.md) maps the modules.

Tag suggestions start from an embedded core. The full index downloads in the background after the first owned page renders. Search works before either download finishes.

## Known limits

- `/lofi/` and `/mpv/` stay native. Neither address space has an owned route.
- Quota unlock and resetting the personalized torrent key open the native page. An archive option with a free or known GP price downloads in the app when the site enables it. Options with unknown prices or insufficient GP stay disabled in the app.
- Gallery page numbers and reader thumbnails come from the gallery's thumbnail pages, because a
  viewer page links only its neighbours. A failed fetch is retried on the next page turn or jump.
- Toplists are an e-hentai.org feature. ExHentai answers `/toplist.php` with a 404, so the tab is hidden there.
- Gallery report and petition actions link to the site's own pages.
- Tag data. The embedded core holds 1,571 popular tags, about 52 KiB of plain text source. The full gzipped text index is about 226 KiB. It downloads at idle after the first owned page renders, replaces the core, and is cached for a week. Popularity data is about 21 KiB gzipped, fetched separately and cached for a week. A failed download leaves the core in place, so less common tags stay missing until a retry succeeds.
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
