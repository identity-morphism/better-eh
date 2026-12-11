# Better EH

A full reskin of `e-hentai.org` and `exhentai.org`. Owned pages — listings, galleries, the reader,
favorites, My Home, toplists, torrents, gallery torrents, My Tags and settings — share one
image-first interface; every other route stays native.

![Search results with demo data](docs/screenshots/browse.webp)

| Gallery                                                             | Reader                                              |
| ------------------------------------------------------------------- | --------------------------------------------------- |
| ![Gallery header and thumbnail grid](docs/screenshots/gallery.webp) | ![Full-screen reader](docs/screenshots/reader.webp) |

Tag completion in the search bar — namespace-aware, popularity-ranked, and reachable from `f:`/`a:` aliases:

![Tag suggestions completing an artist namespace query](docs/screenshots/tags.webp)

<sub>Screenshots use Pepper&amp;Carrot demo data by David Revoy (CC BY 4.0).</sub>

## Features

- **Shell**: one sticky header, pager, and empty/error panel for every owned page. Navigation
  does not reload the document. Back and forward restore the scroll position of each history
  entry. Adding `?eh_native=1` loads the site's own page instead.
- **Browse**: a cover grid sized to each gallery's thumbnail. Cards show the category, rating,
  date, page count, and favorite mark. Resting the pointer or focus on a card warms its gallery
  in the background, so opening it lands instantly. The listing shows a result count. Category chips filter
  the listing.
  Infinite scroll is per view and off until you enable it in settings. The site's seek/jump
  control stays. Filters and panel state persist between visits. The `eh_since`/`eh_until`
  range is app-owned and narrows results in the browser, so counts are approximate. On the
  Watched listing, galleries first seen since your last visit wear a New badge.
- **Tags**: the search field completes tag names by namespace. It handles quoted, exact (`$`),
  and signed terms, plus the `f:` and `a:` aliases. Ranking uses popularity and your own past
  selections. Word initials match too: `bb` completes `big breasts`. Suggestions come from an
  embedded core vocabulary first, and show their gallery count once the popularity data is in.
  Quick tags and filter chips cycle through include, exclude,
  and optional without retyping. Clicking a gallery tag adds it to the search. `Alt`+click
  excludes it.
- **Gallery**: the title hierarchy, tags grouped by namespace with actions and My Tags marks, a
  rating control, and comments you can edit in place. Favorite folders take notes. The archive
  chooser shows sizes and GP prices and downloads in-app. Torrents list on the same page. The
  reader resumes at your last page, and leaving the reader lands on the thumbnails around the
  page you left — appending pages first when gallery infinite scroll is on, and replacing to
  that page's thumbnail page when it is off. A Read later toggle on cards and the gallery page queues
  galleries in the Continue panel, and a gallery read to its last page shows as finished there
  and on its card. Thumbnails use the site's sprite grid and pager.
- **Reader**: single page, two-page spread, or continuous scroll. Fit-height supports zoom and
  pan. Natural-width scrolls. Direction can read right to left. Prefetch warms nearby page
  images, two pages deep each way by default. Set the depth to 0 to turn it off. A strip beside
  the reader shows each nearby page's image state and is on by default. A loading panel covers
  the wait when the visible image has not arrived. Failed images retry with `nl`, and deep zoom
  falls back to the original file. Keys, click zones, and swipes turn pages. Chevron buttons
  at the screen edges turn pages too. An optional slideshow advances on a timer, holds a screen
  wake lock while it runs, and skips pages whose
  images fail. Switching layout keeps the current page on screen. Prefetch pauses while the
  tab is hidden.
- **Account**: My Home shows an overview. Favorites folders support search, notes, ordering,
  and bulk move or delete. Toplists rank galleries. The torrent index filters by status and
  your own torrents, and sorts. `/uconfig.php` edits site settings. My Tags edits your tag
  sets. The settings panel holds a keybinding editor and a JSON backup of settings, the library,
  quick tags, search history and tag learning. `/archiver.php`,
  `/gallerytorrents.php`, and `/news.php` also render in-app.
- **Requests**: loads run at set priorities and cache their results. Settings, reading positions
  and tag learning sync live between tabs, with no reload. A rate-limit notice purges
  queued speculative work. When the page load itself is rate-limited, a banner says so.
  Prefetch stays paused until a foreground request succeeds again. Save-Data and 2G
  connections skip the background vocabulary download and prefetch, unless you turn the gate
  off. A signed-out visit to a page that needs an account shows a login prompt.
- **Input and display**: every action has a keyboard path. Dialogs manage focus. Forced colors
  and reduced motion are honored. Coarse pointers get larger touch targets. The browser smoke
  gate runs axe with the WCAG A and AA rules. A control that fails a name, contrast, or
  landmark check fails CI.

## Controls

| Key                    | Action                             |
| ---------------------- | ---------------------------------- |
| `→` / `D`              | Next page                          |
| `←` / `A`              | Previous page                      |
| `↓` / `S`              | Scroll or pan down (see below)     |
| `↑` / `W`              | Scroll or pan up (see below)       |
| `F`                    | Toggle fit-height / natural-width  |
| `Space`                | Scroll three quarters of a screen  |
| `Shift` + `Space`      | Scroll back three quarters         |
| `R`                    | Reload the current image           |
| `Home` / `End`         | Jump to the first / last page      |
| `G`                    | Go to page (numeric jump)          |
| `Q` / `Esc`            | Return to the gallery              |
| `?`                    | List the reader shortcuts          |
| `Ctrl`/`Cmd` + `+`/`-` | Zoom in fit-height mode            |
| `Ctrl` + scroll wheel  | Zoom in fit-height mode            |
| `Ctrl`/`Cmd` + `0`     | Reset zoom                         |
| Click left 30%         | Previous page (right in RTL)       |
| Click right 30%        | Next page (left in RTL)            |
| Click middle 40%       | Pin/unpin the HUD and page buttons |

`↓`/`↑` (and `W`/`S`) scroll in natural-width and continuous modes and pan the image when zoomed
in fit-height; in fit-height single/spread at 1× they do nothing. `Esc` closes the help panel
first when it is open. Zoom needs fit-height mode. Press `F` first if needed. The letter, arrow,
`?`, `Home`, and `End` keys are rebindable in settings. `Space`, `Shift`+`Space`, and the
`Ctrl`/`Cmd` zoom keys are fixed.

`Ctrl/Cmd + K` focuses search. In the field, arrows and `PageUp`/`PageDown` move through
suggestions, `Enter` applies or submits, `Tab`/`Esc` close, and holding `Ctrl`/`Cmd` while choosing
inserts an exclusion.

## Installation

1. Install a userscript manager ([Violentmonkey](https://violentmonkey.github.io/) recommended).
2. Install from one of these sources:
   - **Sleazy Fork:**  
     `https://sleazyfork.org/en/scripts/606064-better-eh`
   - **Latest release:**  
     `https://github.com/identity-morphism/better-eh/releases/latest/download/better-eh.user.js`

The bundle is published as a release artifact: install from the release asset or Sleazy Fork, and
updates are checked against the latest release.

Tag suggestions start from an embedded core; the full index downloads in the background. Search
works without either download.

## Development

Requires [Bun](https://bun.sh/); `bun install` fetches the pinned toolchain.

```bash
bun run dev         # watch, rebuild and serve on :8080
bun run check       # format, lint and type check
bun run test        # fixture tests, one isolated global per file
bun run release patch --push
```

[Development](docs/DEVELOPMENT.md) covers the browser smoke gate, releases and debugging.
[Architecture](docs/ARCHITECTURE.md) maps the modules.

## Known Limits

- `/lofi/` and `/mpv/` stay native: neither URL space has an owned route.
- My Home is read-only. Quota unlock and resetting the personalized-torrent key open the native
  page. An archive option with a known GP price downloads in-app; unknown prices stay reachable
  on the native page.
- Toplists are an e-hentai.org feature; ExHentai answers `/toplist.php` with a 404, so the tab is
  hidden there.
- Gallery report and petition actions link to the site's own pages.
- Tag data: the embedded core holds 1,571 popular tags (~52 KiB of plain-text source). The full
  gzipped text index (~226 KiB) downloads at idle after the first owned page renders, replaces
  the core and is cached a week; popularity (~21 KiB gzipped) is fetched separately, also cached
  a week. A failed download leaves the core, so less-common tags stay missing until a retry
  succeeds.
- The reader has a numeric page jump (`G` or clicking the counter) but no thumbnail rail: a viewer
  document carries only the current page's links, so the first jump in a gallery fetches the
  gallery's first thumbnail page, then the target range's page if needed, at background priority,
  and caches them for the tab session. Gallery thumbnails remain the visual jump surface.
- Dark theme only: every token compiles from one palette, so a light/system theme needs a second
  token set plus its own forced-colors and contrast audits.
- Site HTML changes can break parsers; the native escape path stays available.

## Contributing

Bug reports and feature requests go through the
[issue templates](https://github.com/identity-morphism/better-eh/issues/new/choose);
[Development](docs/DEVELOPMENT.md) has the local checks, fixture rules, reporting guidance and
the release detail. Report security problems through
[advisories](https://github.com/identity-morphism/better-eh/security/advisories/new), not an issue.
Strip session values from logs and screenshots before posting.

## Data attribution

- **EhTagTranslation** — namespace and tag names come from
  [EhTagTranslation/Database](https://github.com/EhTagTranslation/Database) via its
  [DatabaseReleases](https://github.com/EhTagTranslation/DatabaseReleases) artifact. This project
  redistributes only the compact gzipped key list (`assets/tag-index.txt.gz`).
- **e-hentai-tag-count** — gallery popularity counts come from
  [mokurin000/e-hentai-tag-count](https://github.com/mokurin000/e-hentai-tag-count), reduced to the
  compact `assets/tag-counts.txt.gz` snapshot.
- **Pepper&Carrot** — the README screenshots use cover art and pages from
  [Pepper&Carrot](https://www.peppercarrot.com/) by David Revoy, licensed
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The derived assets remain governed by their upstream licenses and redistribution terms. The
Pepper&Carrot art remains © David Revoy under CC BY 4.0.

## License

MIT — see [LICENSE](LICENSE).
