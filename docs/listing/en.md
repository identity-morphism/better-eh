Better EH is a userscript for e-hentai.org and exhentai.org. It replaces the browse, gallery, favorites, toplist, torrent and reader pages with a different layout and with navigation that does not reload the document. Every other page is served by the site unchanged. Your account, favorites, tags and GP stay on E-Hentai. The script does not send your data to a third party. It downloads public tag data from GitHub or jsDelivr, and all settings stay in your browser.

![Browse results with demo data](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/browse.webp)

_Browse results. Cards use the size of each gallery's own thumbnail and show its category, rating, page count and favorite mark. Filters are remembered between visits. Infinite scroll is optional._

### What changes

Browse and search pages use a cover grid. Each card is sized from the gallery thumbnail the site serves. Category chips filter the listing. Filters and panel state persist between visits.

Gallery pages have a redrawn title hierarchy. Tags are grouped by namespace. Clicking a tag adds it to the search, and `Alt`+click excludes it. You can change the rating and edit your comments in place. Favorite folders take notes. The archive chooser lists sizes and GP prices. Torrents are listed on the gallery page. The reader resumes at your last page, and a read later toggle queues galleries in the Continue panel.

The reader has single page, two page spread and continuous scroll modes. Fit-height supports zoom and pan. Natural width scrolls. Pages can read right to left. The two pages before and after the current page are prefetched by default. Pages can be turned with the keyboard, click zones and swipes. A slideshow option advances on a timer.

Tag suggestions complete names inside a namespace in the search field. Ranking uses gallery counts and tags you have picked before. Quoted phrases, exact terms with `$`, exclusions and the `f:` and `a:` aliases are handled.

Account pages render in the app. My Home shows an overview. Favorite folders support search, notes, ordering and bulk move or delete. Toplists rank galleries, with the tab hidden on ExHentai. The torrent index filters by status and by your own torrents. The news page, My Tags and a settings page with an editable key map are included. Settings export to a JSON backup with your library and history.

| Gallery                                                                                                                                    | Reader                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Gallery header, tags and thumbnails](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/gallery.webp) | ![Full-screen reader with page controls](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/reader.webp) |

![Tag suggestions completing an artist namespace query](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/tags.webp)

_Tag completion in the search field._

### Install

1. Install a userscript manager. [Violentmonkey](https://violentmonkey.github.io/) is recommended. Tampermonkey also works.
2. Press "Install this script" at the top of this page.
3. Open `e-hentai.org` or `exhentai.org` and sign in. The pages listed above use the new interface. Other pages are unchanged.

Add `?eh_native=1` to the address to load the site's own version of a page. Disable or remove the script in your userscript manager to stop using it. No site settings are changed by installing it.

### Good to know

No extra account is needed and there is no tracking. The script talks to E-Hentai and ExHentai, plus the public tag data downloads named above.

Some GP and account actions stay on the native pages. Quota unlock, resetting your personalized torrent key, reporting a gallery and petitions open the site's own pages. An archive option with a known GP price downloads in the app.

The mobile `/lofi/` site is not replaced. The theme is dark only.

Site HTML changes can break a page. The native page is one `?eh_native=1` away. Report a broken page on [GitHub](https://github.com/identity-morphism/better-eh/issues/new/choose).

### Links

[Source and documentation](https://github.com/identity-morphism/better-eh) · [Issues and feedback](https://github.com/identity-morphism/better-eh/issues) · [Releases](https://github.com/identity-morphism/better-eh/releases)

Screenshots use Pepper&Carrot demo data by David Revoy (CC BY 4.0).
