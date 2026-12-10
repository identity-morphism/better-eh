**Make E-Hentai and ExHentai look and feel like a modern gallery site.**

Better EH is a userscript that redesigns the pages you already use — browse results, galleries, favorites, toplists, torrents and the reader — while every other page stays exactly as the site shipped it. It changes how those pages look and respond, not what they do: your account, favorites, tags and GP stay on E-Hentai. Nothing about you is sent anywhere else.

![Browse results with demo data](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/browse.webp)

_Browse: real cover shapes, category, rating, page count and favorite marks, with filters you set once and results that keep loading as you scroll._

### What changes

- **Browse and search** — a cover grid built from each gallery's own thumbnail, with the metadata that matters, remembered filters and optional infinite scroll.
- **Gallery pages** — the title hierarchy, grouped tags you can include or exclude in one click, the rating, comments you can edit in place, favorite folders with notes, archive sizes, torrents, a resume point for the reader and a read-later queue.
- **Reader** — single page, two-page spread or continuous scrolling; fit to height or natural width; zoom, pan and right-to-left; prefetching the next images so page turns feel instant; keyboard, click zones, swipes and an optional timed slideshow.
- **Tag suggestions** — namespace-aware completion in the search box, ranked by popularity, with `f:`/`a:` aliases, quoted phrases and excluded terms. Click a tag on a gallery to add it to the search; Alt-click to exclude it.
- **Your account** — a My Home overview, favorites folders you can search and reorder, toplists (tab hidden on ExHentai), the torrent index, the news page, My Tags and a settings screen with an editable key map and a JSON backup of your settings, library and history.

| Gallery                                                                                                                                    | Reader                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Gallery header, tags and thumbnails](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/gallery.webp) | ![Full-screen reader with page controls](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/reader.webp) |

![Tag suggestions completing an artist namespace query](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/tags.webp)

_Tag completion in the search field._

### Install

1. Install a userscript manager — [Violentmonkey](https://violentmonkey.github.io/) is recommended; Tampermonkey works too.
2. Press **Install this script** at the top of this page.
3. Open `e-hentai.org` or `exhentai.org` and sign in as usual. The new interface replaces the old one on the pages above; everywhere else is untouched.

To go back to the site's own page at any time, add `?eh_native=1` to the address. To stop using the script entirely, disable or remove it in your userscript manager — no site settings were changed.

### Good to know

- **No account, no tracking.** The script only talks to E-Hentai/ExHentai and downloads its public tag data from GitHub or jsDelivr. All settings live in your browser.
- **Some GP and account actions stay native.** Quota unlock, resetting your personalized torrent key, reporting a gallery and petitions open the site's own pages. An archive with a known GP price downloads without leaving the page.
- **The mobile `/lofi/` site is not reskinned.**
- **Dark theme only.**
- **Site changes can break a page.** The native page is always one `?eh_native=1` away. Broken pages are best reported on [GitHub](https://github.com/identity-morphism/better-eh/issues/new/choose).

### Links

[Source and documentation](https://github.com/identity-morphism/better-eh) · [Issues and feedback](https://github.com/identity-morphism/better-eh/issues) · [Releases](https://github.com/identity-morphism/better-eh/releases)

Screenshots use Pepper&Carrot demo data by David Revoy (CC BY 4.0).
