Better EH is a userscript for e-hentai.org and exhentai.org. It replaces the browse, gallery, reader, favorites, My Home, toplist, torrent, My Tags, archive, news and settings pages with a different layout and with navigation that does not reload the document. Every other page is served by the site unchanged. Your account, favorites, tags and GP stay on E-Hentai. The script does not send your data to a third party. It downloads public tag data from GitHub or jsDelivr, and all settings stay in your browser.

![Browse results with demo data](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/browse.webp)

_Browse results. Cards use the size of each gallery's own thumbnail and show its category, rating, date, page count and favorite mark. Filters are remembered between visits. Infinite scroll is optional._

### What changes

A cover grid for browsing, tag suggestions in search, redrawn gallery pages, and a reader with single page, spread and continuous modes. The [README](https://github.com/identity-morphism/better-eh#features) lists the features and controls.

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

Some actions stay on the site's own pages; the [known limits](https://github.com/identity-morphism/better-eh#known-limits) list them. The theme is dark only.

Site HTML changes can break a page. The native page is one `?eh_native=1` away. Report a broken page on [GitHub](https://github.com/identity-morphism/better-eh/issues/new/choose).

### Links

[Source and documentation](https://github.com/identity-morphism/better-eh) · [Issues and feedback](https://github.com/identity-morphism/better-eh/issues) · [Releases](https://github.com/identity-morphism/better-eh/releases)

Screenshots use Pepper&Carrot demo data by David Revoy (CC BY 4.0).
