/**
 * The local site the browser tools run against: one fixture per owned route, plus the `GM_*` shim
 * the userscript needs outside a manager. The smoke gate (`smoke.ts`) and the visual preview
 * (`preview.ts`) both serve it.
 */

import { favoriteFolderInputs } from "../ui/fixtures";

export const ROOT = `${import.meta.dir}/../..`;

/** One fixture per route path, so each owned view boots from a page the parser recognizes. */
export const FIXTURES: Record<string, string> = {
  "/": "list.html",
  "/popular": "list.html",
  "/watched": "list-watched.html",
  "/doujinshi": "list.html",
  "/tag/female:big_brevity": "list.html",
  "/uploader/alice74": "list-uploader.html",
  "/g/111/aaaa/": "gallery.html",
  "/g/222/bbbb/": "gallery-api.html",
  "/g/123456/abcdef1234/": "gallery.html",
  // The viewer fixture links back to this gallery; the reader's mount warm fetches it.
  "/g/987654/abcdef1234/": "gallery.html",
  "/gallerytorrents.php": "gallerytorrents.html",
  "/archiver.php": "archive.html",
  "/mytags": "mytags.html",
  "/s/hash123/987654-2/": "viewer.html",
  "/s/hash123/987654-3": "viewer-last.html",
  "/toplist.php": "toplist.html",
  "/favorites.php": "favorites.html",
  "/torrents.php": "torrents.html",
  "/home.php": "home.html",
  "/uconfig.php": "uconfig.html",
  "/news.php": "news.html",
};

/** An in-memory userscript manager: enough of `GM_*` for the bundle to run in a plain page. */
export const GM_SHIM = `
  (() => {
    const store = Object.create(null);
    window.__ehStore = store;
    window.GM_getValue = (key, fallback) => (key in store ? store[key] : fallback);
    window.GM_setValue = (key, value) => { store[key] = value; };
    window.GM_deleteValue = (key) => { delete store[key]; };
    window.GM_addStyle = (css) => {
      const style = document.createElement("style");
      style.textContent = css;
      (document.head ?? document.documentElement).append(style);
      return style;
    };
    window.GM_registerMenuCommand = () => {};
  })();
`;

type Resolved = Response | string | null;

export interface FixtureServerOptions {
  port: number;
  /**
   * First say on every request. A `Response` is sent as is, a string is served as an HTML page, and
   * null falls through to the fixtures.
   */
  resolve?: (url: URL, request: Request) => Resolved | Promise<Resolved>;
  /** Rewrites every HTML page on its way out. */
  decorate?: (html: string, url: URL, request: Request) => string;
  /** Extra headers for HTML pages. */
  headers?: Record<string, string>;
}

/** The fixture behind `url`, or null when no owned route matches it. */
async function fixturePage(url: URL): Promise<string | null> {
  const name =
    url.pathname === "/toplist.php" && url.searchParams.has("broken")
      ? "toplist-broken.html"
      : FIXTURES[url.pathname];
  if (name === undefined) {
    return null;
  }
  const body = await Bun.file(`${ROOT}/test/fixtures/${name}`).text();
  // The settings fixture gains the folder names the favorite menu reads from that page.
  return url.pathname === "/uconfig.php"
    ? body.replace("</body>", `<div hidden>${favoriteFolderInputs()}</div></body>`)
    : body;
}

/** Serve the fixtures on the loopback interface. */
export function startFixtureServer(options: FixtureServerOptions): Bun.Server<undefined> {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: options.port,
    async fetch(request) {
      const url = new URL(request.url);
      const resolved = (await options.resolve?.(url, request)) ?? null;
      if (resolved instanceof Response) {
        return resolved;
      }
      if (resolved === null && url.pathname === "/gallerypopups.php") {
        return new Response("favorites", {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      const page = resolved ?? (await fixturePage(url));
      if (page === null) {
        return new Response("not found", { status: 404 });
      }
      return new Response(options.decorate?.(page, url, request) ?? page, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "access-control-allow-origin": "*",
          ...options.headers,
        },
      });
    },
  });
}
