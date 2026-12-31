import {
  filterByDateRange,
  isDateRangeActive,
  listRequestUrl,
  withDateRange,
} from "../data/list-date";
import type { DateRange } from "../data/list-date";
import { applyPersistedListFilters } from "../data/list-filters";
import { parseArchivePage } from "../parse/archive";
import { parseFavorites } from "../parse/favorites";
import { parseGalleryPage, parseGalleryThumbPage } from "../parse/gallery";
import { parseGalleryTorrents } from "../parse/gallery-torrents";
import { parseHome } from "../parse/home";
import { parseListPage } from "../parse/list";
import { parseMyTags } from "../parse/my-tags";
import { parseNews } from "../parse/news";
import { parseSearchQuery, tagTokenFromHref, uploaderTokenFromHref } from "../parse/query";
import {
  assertArchivePage,
  assertFavoritesPage,
  assertGalleryPage,
  assertGalleryTorrentsPage,
  assertHomePage,
  assertListPage,
  assertMyTagsPage,
  assertNewsPage,
  assertSettingsPage,
  assertToplistPage,
  assertTorrentsPage,
  assertViewerPage,
} from "../parse/sanity";
import { parseToplist } from "../parse/toplist";
import { parseTorrents } from "../parse/torrents";
import { parseUconfig } from "../parse/uconfig";
import { GALLERY_PATH, safeUrl } from "../parse/url";
import { parseViewer } from "../parse/viewer";
import { documentTitle, SITE_PATHS } from "../site";
import type { HtmlResponse } from "../transport/loader";
import { loader } from "../transport/loader";
import type { Lru } from "../transport/lru";
import { createLru } from "../transport/lru";
import type { PriorityClass } from "../transport/queue";
import type { ListItem } from "../types";
import type { CursorPage, PageSource } from "../ui/page-cursor";
import { forgetThumbPages, seedThumbPage, thumbPageAt } from "../ui/page-jump";
import { renderArchive } from "../views/archive";
import type { ViewContext } from "../views/context";
import { favoritesLabels, renderFavorites } from "../views/favorites";
import { renderGallery } from "../views/gallery";
import { renderGalleryTorrents } from "../views/gallery-torrents";
import { renderHome } from "../views/home";
import { listLabels, renderList } from "../views/list";
import { renderMyTags } from "../views/my-tags";
import { renderNews } from "../views/news";
import { renderSettings } from "../views/settings";
import { renderToplist } from "../views/toplist";
import { renderTorrents } from "../views/torrents";
import { mountViewer } from "../views/viewer";
import {
  ALL_CATEGORY_BITS,
  categoryPathBit,
  isPath,
  SCOPE_PATHS,
  UPLOADER_PATH,
  VIEWER_PATH,
  withoutTrailingSlash,
} from "./identity";
import type {
  ListRouteData,
  LoadOptions,
  OwnedKind,
  OwnedRoute,
  PrepareContext,
  PreparedRoute,
  Route,
  RouteDataByKind,
  RouteItemByKind,
  RouteOf,
  RouteTable,
  RouteView,
  RouteViewDeps,
  RouteViewFor,
} from "./types";

/** The table-backed way to reach a route's adapter or to classify a URL. */
export interface RouteViews {
  /** Resolve the adapter for an owned route, retaining the kind's data type. */
  routeView<K extends OwnedKind>(route: RouteOf<K>): RouteViewFor<K>;
  routeView(route: Route): RouteView<unknown>;
  /** Classify a URL against the owned kinds; null means the site owns the page. */
  match(url: URL): OwnedRoute | null;
}

/** How many recently parsed document routes keep their data for a history move back. */
const ROUTE_DATA_CACHE_LIMIT = 8;

/**
 * How many parsed appended pages stay resident for the whole table. Parsed items are far smaller
 * than the HTML documents the loader caches, and they outlive that cache's evictions, so a seek
 * back into appended pages answers from memory instead of refetching through the queue. One budget,
 * not one per kind: a session that visits ten paginating kinds would otherwise hold ten times
 * this.
 */
const PARSED_PAGE_CACHE_LIMIT = 128;

/**
 * The parsed appended pages the paginating kinds share, held against the page address alone. A page
 * URL belongs to the kind whose row fetched it, so each row reads its own kind back out.
 */
type ParsedPageCache = Lru<string, CursorPage<unknown>>;

/**
 * Reject a page whose markup no longer matches the view.
 *
 * `doc` is null on the loader path (`loadPage`), where parsed data arrives without a document; the
 * viewer check needs no document, and the document-reading checks fail closed on null.
 */
type SanityFn<K extends OwnedKind> = (data: RouteDataByKind[K], doc: Document | null) => void;

/** The per-route data of a document route: how to parse it, draw it, name it, and how to fetch it. */
interface DocumentSpec<K extends OwnedKind> {
  /**
   * Address to fetch instead of the route's own, when the route has to be translated before the
   * site sees it (e.g. the app's date range becomes the site's `seek` cursor).
   */
  request?: (route: RouteOf<K>) => string;
  /** Parse the document; `url` is the loader's final address, not the requested one. */
  parse(doc: Document, url: string, route: RouteOf<K>): RouteDataByKind[K];
  /** Reject a page whose markup no longer matches the view; the app then opens the native page. */
  sanity: SanityFn<K>;
  /** Parse one appended page from the same document; omitted when the route does not paginate. */
  page?: (doc: Document, url: string) => CursorPage<RouteItemByKind[K]>;
  /**
   * Answer an appended page from a cache this kind does not own (the gallery's reader thumb cache),
   * when it already holds that exact page. Checked before the loader, after this kind's own
   * parsed-page cache.
   */
  recallPage?: (url: string) => CursorPage<RouteItemByKind[K]> | undefined;
  /** Record a freshly parsed appended page in that same shared cache, when the kind has one. */
  seedPage?: (url: string, page: CursorPage<RouteItemByKind[K]>) => void;
  /** Forget this route's entries in that shared cache, on invalidation. */
  forgetPages?: (routeUrl: string) => void;
  /** Apply this route's paging policy to the append feed. */
  feed?: (
    route: RouteOf<K>,
    source: PageSource<RouteItemByKind[K]>,
  ) => PageSource<RouteItemByKind[K]>;
  render(
    host: HTMLElement,
    data: RouteDataByKind[K],
    ctx: ViewContext,
    pageSource?: PageSource<RouteItemByKind[K]>,
  ): void;
  /** Document title (with the site suffix); the view's bare heading literal stays in the view. */
  title: (data: RouteDataByKind[K]) => string;
  /**
   * Load already-parsed data through the page loader instead of fetching a document here. The
   * viewer is the one such route: it asks the loader's viewer cache and seeds it, so it cannot use
   * the document fetch, and `fresh` keeps it out of this cache.
   */
  loadPage?: (url: string, signal: AbortSignal, fresh: boolean) => Promise<RouteDataByKind[K]>;
  /** Load past the document cache; the shell can change a page's server state, and then it lies. */
  fresh?: boolean;
}

/**
 * Build one document route's adapter: the loaded document, parsed by `spec`, is the only data
 * source for both entry points, so a redirect cannot leave the data pointing at the requested URL.
 *
 * A paginated spec also gets a page source built from the same document loader, tag and parse
 * function, so appended pages cannot drift from page one; only the request class changes.
 */
function documentView<K extends OwnedKind>(
  deps: RouteViewDeps,
  parsedPages: ParsedPageCache,
  spec: DocumentSpec<K>,
): RouteViewFor<K> {
  // History moves back to a page the app just rendered should not refetch it. The cap keeps a long
  // session's visits from retaining every parsed document; `fresh` (and an always-fresh spec, such
  // as settings or the archive chooser) still goes to the network.
  const cached = createLru<string, RouteDataByKind[K]>(ROUTE_DATA_CACHE_LIMIT);
  const cacheable = spec.fresh !== true;
  const remember = (route: RouteOf<K>, data: RouteDataByKind[K]): void => {
    if (!cacheable) {
      return;
    }
    cached.set(route.url, data);
  };

  const fetchDocument = (
    url: string,
    signal: AbortSignal,
    priority: PriorityClass,
    options?: LoadOptions,
  ): Promise<HtmlResponse> =>
    deps.document(url, {
      signal,
      priority,
      ...(spec.fresh === true || options?.fresh === true ? { fresh: true } : {}),
    });

  const page = spec.page;
  // Parsed appended pages outlive the loader's document LRU and answer seeks without the queue. The
  // store is shared, so a route invalidation empties it for every kind: a mutation shifted what
  // later pages hold, and a refetch of a page that did not shift is the cheaper mistake.
  const pageSource: PageSource<RouteItemByKind[K]> | undefined =
    page === undefined
      ? undefined
      : async (url, signal) => {
          const hit = parsedPages.get(url) as CursorPage<RouteItemByKind[K]> | undefined;
          if (hit !== undefined) {
            return hit;
          }
          const recalled = spec.recallPage?.(url);
          if (recalled !== undefined) {
            parsedPages.set(url, recalled);
            return recalled;
          }
          const { doc, url: finalUrl } = await fetchDocument(url, signal, "append");
          const result = page(doc, finalUrl);
          parsedPages.set(url, result);
          if (finalUrl !== url) {
            parsedPages.set(finalUrl, result);
          }
          spec.seedPage?.(url, result);
          return result;
        };

  const feed = (route: RouteOf<K>): PageSource<RouteItemByKind[K]> | undefined => {
    if (pageSource === undefined) {
      return undefined;
    }
    return spec.feed === undefined ? pageSource : spec.feed(route, pageSource);
  };

  return {
    prepare: (route) => ({ route, bootUrl: null, state: {} }),
    load: async (route, signal, options) => {
      const force = options?.fresh === true;
      if (spec.loadPage !== undefined) {
        // No document reaches this path, so the sanity check runs on the data alone (null doc).
        const data = await spec.loadPage(route.url, signal, force);
        spec.sanity(data, null);
        return data;
      }
      if (!force) {
        const hit = cached.get(route.url);
        if (hit !== undefined) {
          return hit;
        }
      }
      const { doc, url } = await fetchDocument(
        spec.request?.(route) ?? route.url,
        signal,
        "navigation",
        force ? { fresh: true } : options,
      );
      const data = spec.parse(doc, url, route);
      spec.sanity(data, doc);
      remember(route, data);
      return data;
    },
    seed: (route, data) => {
      remember(route, data);
    },
    // The loader's invalidate drops its cached copies and stops an in-flight load from
    // re-caching pre-invalidation data, so deleting the route-cache entry is the whole job here:
    // the next load refetches through the loader instead of serving this cache.
    invalidate: (route) => {
      deps.invalidate(route.url);
      cached.delete(route.url);
      parsedPages.clear();
      spec.forgetPages?.(route.url);
    },
    parse: (doc, route) => {
      const data = spec.parse(doc, route.url, route);
      spec.sanity(data, doc);
      return data;
    },
    render: (host, data, ctx, route) => spec.render(host, data, ctx, feed(route)),
    title: (data) => spec.title(data),
    feed,
  };
}

/** The client-side posted-date range a list route carries. */
function listRange(route: RouteOf<"list">): DateRange {
  return { since: route.query.since, until: route.query.until };
}

/**
 * Parse a list page under the route's own date policy: the initial page is bounded and paged links
 * carry the range, so the view never has to re-wrap the feed.
 */
function listRouteData(route: RouteOf<"list">, doc: Document, url: string): ListRouteData {
  const page = parseListPage(doc, url);
  const range = listRange(route);
  if (!isDateRangeActive(range)) {
    return { page, query: route.query, scope: route.scope };
  }
  const filtered = filterByDateRange(page.items, range);
  return {
    page: {
      ...page,
      items: filtered.items,
      nextHref:
        page.nextHref !== null && !filtered.crossedSince
          ? withDateRange(page.nextHref, range)
          : null,
    },
    query: route.query,
    scope: route.scope,
  };
}

/** The list route's append feed: every appended page is bounded and its next link carried. */
function listFeed(route: RouteOf<"list">, source: PageSource<ListItem>): PageSource<ListItem> {
  const range = listRange(route);
  if (!isDateRangeActive(range)) {
    return source;
  }
  return async (url, signal) => {
    const page = await source(withDateRange(url, range), signal);
    const kept = filterByDateRange(page.items, range);
    return {
      items: kept.items,
      next: kept.crossedSince || page.next === null ? null : withDateRange(page.next, range),
    };
  };
}

/**
 * Prepare a listing address: remembered filters fill a bare listing, and a cold load starts the
 * site's cursor at the range's newest day. The browser must first load that effective address;
 * in-app navigation loads it through the row's request translation instead.
 */
function prepareListRoute(
  route: RouteOf<"list">,
  context: PrepareContext,
): PreparedRoute<RouteOf<"list">> {
  const filtered = applyPersistedListFilters(route);
  const requestUrl = listRequestUrl(filtered.url);
  const bootUrl =
    context.previous === null && (filtered.url !== route.url || requestUrl !== filtered.url)
      ? requestUrl
      : null;
  return { route: filtered, bootUrl, state: {} };
}

/**
 * The reader keeps the marker that lets its back action pop the gallery entry instead of opening a
 * paged gallery URL; replace-navigations (next/previous page) preserve the current marker.
 */
function prepareViewerRoute(
  route: RouteOf<"viewer">,
  context: PrepareContext,
): PreparedRoute<RouteOf<"viewer">> {
  const remembered = context.previousState.fromGallery === true;
  const fromGallery = context.replace ? remembered : context.previous?.kind === "gallery";
  return { route, bootUrl: null, state: { fromGallery } };
}

/** The zero-based thumbnail-page index a gallery address names (the bare address is page zero). */
function thumbIndexOf(url: string): number | null {
  const parsed = safeUrl(url);
  if (parsed === null) {
    return null;
  }
  return Math.max(0, Number.parseInt(parsed.searchParams.get("p") ?? "", 10) || 0);
}

/**
 * Build the route table. Each entry pairs the URL shape that produces its kind with the adapter
 * that renders it; the mapped type makes a missing or mismatched kind a compile error.
 */
export function createRouteViews(deps: RouteViewDeps): RouteViews {
  const parsedPages: ParsedPageCache = createLru(PARSED_PAGE_CACHE_LIMIT);
  const table: RouteTable = {
    viewer: {
      match: (url) => (VIEWER_PATH.test(url.pathname) ? { kind: "viewer", url: url.href } : null),
      ...documentView<"viewer">(deps, parsedPages, {
        fresh: true,
        loadPage: async (url, signal, fresh) => {
          return deps.viewerPage(url, {
            signal,
            priority: "navigation",
            fresh,
          });
        },
        parse: (doc, url) => {
          const data = parseViewer(doc, url);
          // The initial document never went through the page loader; seed it for prefetch.
          deps.seedViewerPage(data.viewerUrl, data);
          return data;
        },
        // The viewer check reads only the parsed data, so it covers both the loader path
        // (null document) and the initial-document parse.
        sanity: (data) => assertViewerPage(data),
        render: (host, data, ctx) =>
          mountViewer(host, data, ctx, {
            viewerPage: deps.viewerPage,
            retryWithNl: deps.retryWithNl,
            document: deps.document,
          }),
        title: (data) => documentTitle(data.galleryTitle.primary, data.counterText),
      }),
      prepare: prepareViewerRoute,
    },
    gallery: {
      match: (url) => (GALLERY_PATH.test(url.pathname) ? { kind: "gallery", url: url.href } : null),
      ...documentView<"gallery">(deps, parsedPages, {
        parse: parseGalleryPage,
        sanity: assertGalleryPage,
        page: parseGalleryThumbPage,
        // Thumbnail pages live in the reader's thumb cache as well as this kind's parsed-page
        // cache, so a page the reader jumped through (or the gallery appended last visit) answers
        // the next append or seek either way round.
        recallPage: (url) => {
          const index = thumbIndexOf(url);
          if (index === null) {
            return undefined;
          }
          const hit = thumbPageAt(url, index);
          return hit === undefined ? undefined : { items: hit.thumbs, next: hit.next };
        },
        seedPage: (url, result) => {
          const index = thumbIndexOf(url);
          if (index !== null) {
            seedThumbPage(url, index, { thumbs: result.items, next: result.next });
          }
        },
        forgetPages: (routeUrl) => {
          forgetThumbPages(routeUrl);
        },
        render: (host, data, ctx, pageSource) =>
          renderGallery(host, data, ctx, { pageSource, document: deps.document }),
        title: (data) => documentTitle(data.title.primary),
      }),
    },
    list: {
      match: (url) => {
        if (UPLOADER_PATH.test(url.pathname)) {
          const text = uploaderTokenFromHref(url.href, url.href);
          if (text !== null) {
            return {
              kind: "list",
              url: url.href,
              query: { ...parseSearchQuery(url), text },
              scope: "uploader",
            };
          }
        }

        const categoryBit = categoryPathBit(url.pathname);
        if (categoryBit !== null || url.pathname.startsWith("/tag/")) {
          const query = parseSearchQuery(url);
          if (categoryBit !== null && categoryBit !== 0) {
            // A category path shows one category. Carry that into the query so the filter chips
            // and the heading describe the same result set, and so the next search keeps the
            // category.
            query.cats = ALL_CATEGORY_BITS & ~categoryBit;
          }
          return { kind: "list", url: url.href, query, scope: "search" };
        }

        const scope = SCOPE_PATHS[withoutTrailingSlash(url.pathname)];
        if (scope !== undefined) {
          return { kind: "list", url: url.href, query: parseSearchQuery(url), scope };
        }

        return null;
      },
      ...documentView<"list">(deps, parsedPages, {
        request: (route) => listRequestUrl(route.url),
        parse: (doc, url, route) => listRouteData(route, doc, url),
        sanity: (data, doc) => assertListPage(data.page, doc),
        page: (doc, url) => {
          const page = parseListPage(doc, url);
          return { items: page.items, next: page.nextHref };
        },
        feed: listFeed,
        render: (host, data, ctx, pageSource) =>
          renderList(host, data.page, data.query, ctx, data.scope, { pageSource }),
        title: (data) => {
          const pathTag = tagTokenFromHref(new URL(data.page.url).pathname, data.page.url);
          return documentTitle(listLabels(data.query, data.scope, pathTag).title);
        },
      }),
      prepare: prepareListRoute,
    },
    torrents: {
      match: (url) =>
        isPath(url.pathname, SITE_PATHS.torrents) ? { kind: "torrents", url: url.href } : null,
      ...documentView<"torrents">(deps, parsedPages, {
        parse: parseTorrents,
        sanity: assertTorrentsPage,
        render: renderTorrents,
        title: () => documentTitle("Torrents"),
      }),
    },
    galleryTorrents: {
      match: (url) =>
        isPath(url.pathname, SITE_PATHS.galleryTorrents)
          ? { kind: "galleryTorrents", url: url.href }
          : null,
      ...documentView<"galleryTorrents">(deps, parsedPages, {
        parse: parseGalleryTorrents,
        sanity: assertGalleryTorrentsPage,
        render: (host, data, ctx) => renderGalleryTorrents(host, data, ctx),
        title: (data) =>
          documentTitle(data.title === "" ? "Torrents" : `Torrents for ${data.title}`),
      }),
    },
    archive: {
      match: (url) =>
        isPath(url.pathname, SITE_PATHS.archive) ? { kind: "archive", url: url.href } : null,
      ...documentView<"archive">(deps, parsedPages, {
        parse: parseArchivePage,
        sanity: assertArchivePage,
        render: (host, data, ctx) => renderArchive(host, data, ctx),
        title: () => documentTitle("Archive Download"),
        // An unlocked resample and the printed GP price are server state; a cached chooser can be stale.
        fresh: true,
      }),
    },
    home: {
      match: (url) =>
        isPath(url.pathname, SITE_PATHS.home) ? { kind: "home", url: url.href } : null,
      ...documentView<"home">(deps, parsedPages, {
        parse: parseHome,
        sanity: assertHomePage,
        render: (host, data, ctx) => renderHome(host, data, ctx),
        title: () => documentTitle("My Home"),
      }),
    },
    myTags: {
      match: (url) =>
        isPath(url.pathname, SITE_PATHS.myTags) ? { kind: "myTags", url: url.href } : null,
      ...documentView<"myTags">(deps, parsedPages, {
        parse: parseMyTags,
        sanity: assertMyTagsPage,
        render: (host, data, ctx) => renderMyTags(host, data, ctx, { document: deps.document }),
        title: () => documentTitle("My Tags"),
      }),
    },
    favorites: {
      match: (url) =>
        isPath(url.pathname, SITE_PATHS.favorites) ? { kind: "favorites", url: url.href } : null,
      ...documentView<"favorites">(deps, parsedPages, {
        parse: parseFavorites,
        sanity: assertFavoritesPage,
        render: (host, data, ctx) => renderFavorites(host, data, ctx),
        title: (data) => documentTitle(...favoritesLabels(data).title),
      }),
    },
    toplist: {
      match: (url) =>
        isPath(url.pathname, SITE_PATHS.toplist) ? { kind: "toplist", url: url.href } : null,
      ...documentView<"toplist">(deps, parsedPages, {
        parse: parseToplist,
        sanity: assertToplistPage,
        render: renderToplist,
        title: (data) =>
          data.kind === "category" ? documentTitle(data.title) : documentTitle("Toplists"),
      }),
    },
    news: {
      match: (url) =>
        isPath(url.pathname, SITE_PATHS.news) ? { kind: "news", url: url.href } : null,
      ...documentView<"news">(deps, parsedPages, {
        parse: parseNews,
        sanity: assertNewsPage,
        render: (host, data, ctx) => renderNews(host, data, ctx),
        title: () => documentTitle("News"),
      }),
    },
    settings: {
      match: (url) =>
        isPath(url.pathname, SITE_PATHS.uconfig) ? { kind: "settings", url: url.href } : null,
      ...documentView<"settings">(deps, parsedPages, {
        // The settings page reads no URL.
        parse: parseUconfig,
        sanity: assertSettingsPage,
        render: (host, data, ctx) => renderSettings(host, data, ctx),
        title: () => documentTitle("Settings"),
        // A save changes this page's server state, so the cached copy is the pre-save page.
        fresh: true,
      }),
    },
  };

  function viewFor<K extends OwnedKind>(route: RouteOf<K>): RouteViewFor<K>;
  function viewFor(route: Route): RouteView<unknown>;
  function viewFor(route: Route): RouteView<unknown> {
    if (route.kind === "native" || !Object.hasOwn(table, route.kind)) {
      throw new Error(`Cannot render a ${route.kind} route`);
    }
    return table[route.kind];
  }

  function match(url: URL): OwnedRoute | null {
    // The kinds' path shapes are disjoint, so table order only keeps the scan deterministic.
    const entries: ReadonlyArray<{ match(url: URL): OwnedRoute | null }> = Object.values(table);
    for (const entry of entries) {
      const route = entry.match(url);
      if (route !== null) {
        return route;
      }
    }
    return null;
  }

  return { routeView: viewFor, match };
}

const productionViews = createRouteViews(loader);

export function routeView(route: Route): RouteView<unknown> {
  return productionViews.routeView(route);
}

/** Production owned-route classifier, used by `parseRoute` after its origin checks. */
export const matchOwnedRoute: RouteViews["match"] = (url: URL) => productionViews.match(url);
