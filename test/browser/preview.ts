/**
 * Visual preview: the built userscript over the local fixtures, for looking at UI changes in any
 * browser without signing in to the site.
 *
 * Run with `bun run preview`, then open the printed address. Pages get the in-memory `GM_*` shim,
 * drawn placeholders for every image, and a content policy that keeps all requests on this server.
 * Settings live as long as the document: a reload starts from the defaults.
 */

import { FIXTURES, GM_SHIM, ROOT, startFixtureServer } from "./fixture-server";
import {
  readerPage,
  STRESS_GALLERY,
  STRESS_LIST,
  STRESS_PAGE_COUNT,
  stressGallery,
  stressList,
} from "./stress";

const INDEX = "/__preview";
const BUNDLE = `${ROOT}/dist/better-eh.user.js`;

/** The invented member id the signed-in variant carries; it names no account. */
const MEMBER_COOKIE = "ipb_member_id=42";

const PAGES: ReadonlyArray<readonly [string, string]> = [
  ["Listing", "/"],
  ["Listing, very long titles", STRESS_LIST],
  ["Popular", "/popular"],
  ["Watched", "/watched"],
  ["Category", "/doujinshi"],
  ["Tag", "/tag/female:big_brevity"],
  ["Uploader", "/uploader/alice74"],
  ["Gallery", "/g/123456/abcdef1234/"],
  ["Gallery, 90+ tags and long titles", STRESS_GALLERY],
  ["Reader", "/s/hash123/987654-2/"],
  ["Reader, long title and 1234 pages", "/s/0000000000/900001-600"],
  ["Settings", "/uconfig.php"],
  ["Favorites", "/favorites.php"],
  ["Toplist", "/toplist.php"],
  ["Torrents", "/torrents.php"],
  ["Gallery torrents", "/gallerytorrents.php?gid=987654&t=abcdef1234"],
  ["Archive", "/archiver.php?gid=123456&token=abcdef1234"],
  ["My Home", "/home.php"],
  ["My Tags", "/mytags"],
  ["News", "/news.php"],
];

/** Sends the userscript's off-site requests to this server, and refuses the rest. */
const FETCH_SHIM = `
  (() => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.origin === location.origin) {
        return nativeFetch(input, init);
      }
      const local = url.pathname.endsWith("/api.php")
        ? "/api.php"
        : /\\/assets\\/tag-(?:index|counts)\\.txt\\.gz$/.exec(url.pathname)?.[0];
      return local
        ? nativeFetch(local, init)
        : Promise.reject(new TypeError("preview: external requests are blocked"));
    };
  })();
`;

const CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
].join("; ");

function svg(width: number, height: number, body: string): Response {
  return new Response(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="sans-serif" text-anchor="middle">${body}</svg>`,
    { headers: { "content-type": "image/svg+xml" } },
  );
}

/** A labelled, colored rectangle whose hue follows its label, so neighbours stay distinct. */
function panel(x: number, width: number, height: number, label: string): string {
  let hue = 7;
  for (let index = 0; index < label.length; index++) {
    hue = (hue * 31 + label.charCodeAt(index)) % 360;
  }
  const text = label.replace(/[^\w .-]/g, "");
  return (
    `<rect x="${x}" width="${width}" height="${height}" fill="hsl(${hue} 35% 40%)" stroke="hsl(${hue} 35% 70%)" stroke-width="4"/>` +
    `<text x="${x + width / 2}" y="${height / 2}" fill="#fff" font-size="${Math.round(width / 10)}">${text}</text>`
  );
}

function placeholder(pathname: string): Response {
  const name = pathname.split("/").at(-1) ?? "image";
  const isPage = pathname.includes("/pages/") || name.startsWith("page-");
  const [width, height] = isPage ? [800, 1200] : [250, 353];
  return svg(width, height, panel(0, width, height, name));
}

/** Cells and cell height of the sheets the plain gallery fixture cuts its thumbnails from. */
const FIXTURE_SHEETS: Record<string, readonly [number, number]> = {
  "a.jpg": [2, 150],
  "b.jpg": [1, 150],
};

/**
 * A thumbnail strip of 200px cells, the shape of the site's sprite sheets. The app scales a sheet
 * by the number of thumbnails cut from it, so the width has to match; the stress sheets hold
 * twenty.
 */
function sprite(pathname: string): Response {
  const name = pathname.split("/").at(-1) ?? "sprite";
  const [count, height] = FIXTURE_SHEETS[name] ?? [20, 282];
  const cells = Array.from({ length: count }, (_, index) =>
    panel(index * 200, 200, height, `${name} ${index + 1}`),
  );
  return svg(count * 200, height, cells.join(""));
}

function indexPage(): Response {
  const open = (as: string, path: string): string =>
    `${INDEX}/open?as=${as}&amp;to=${encodeURIComponent(path)}`;
  const rows = PAGES.map(
    ([label, path]) =>
      `<tr><td>${label}</td><td><a href="${open("member", path)}">signed in</a></td><td><a href="${open("guest", path)}">guest</a></td></tr>`,
  ).join("\n");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Better EH preview</title><style>:root{color-scheme:light dark}body{font:16px/1.6 sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem}td{padding:0.2rem 1rem 0.2rem 0}</style></head><body><h1>Better EH preview</h1><table>${rows}</table></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

/** Set or clear the session cookie, then go to the page that was asked for. */
function openAs(url: URL): Response {
  const to = url.searchParams.get("to") ?? "/";
  const cookie =
    url.searchParams.get("as") === "member" ? MEMBER_COOKIE : `${MEMBER_COOKIE}; Max-Age=0`;
  return new Response(null, {
    status: 302,
    headers: {
      location: to.startsWith("/") && !to.startsWith("//") ? to : INDEX,
      "set-cookie": `${cookie}; Path=/; SameSite=Lax`,
    },
  });
}

function resolve(url: URL): Response | string | null | Promise<Response | string> {
  const { pathname } = url;
  if (pathname === INDEX) {
    return indexPage();
  }
  if (pathname === `${INDEX}/open`) {
    return openAs(url);
  }
  if (pathname === `${INDEX}/shim.js`) {
    return new Response(`${GM_SHIM}${FETCH_SHIM}`, {
      headers: { "content-type": "text/javascript" },
    });
  }
  if (pathname === `${INDEX}/better-eh.user.js`) {
    // Read per request, so a rebuild shows up on the next reload.
    return new Response(Bun.file(BUNDLE), {
      headers: { "content-type": "text/javascript", "cache-control": "no-store" },
    });
  }
  if (pathname.startsWith(`${INDEX}/img/`)) {
    return placeholder(pathname);
  }
  if (pathname.startsWith("/sprites/")) {
    return sprite(pathname);
  }
  if (/^\/assets\/tag-(?:index|counts)\.txt\.gz$/.test(pathname)) {
    return new Response(Bun.file(`${ROOT}${pathname}`));
  }
  if (pathname === "/api.php") {
    return Response.json({ rating_avg: 4.61, rating_cnt: 11, rating_usr: 3 });
  }
  if (pathname === STRESS_GALLERY) {
    return stressGallery();
  }
  if (pathname === STRESS_LIST) {
    return stressList();
  }
  if (Object.hasOwn(FIXTURES, pathname)) {
    return null;
  }
  const reader = /^\/s\/(\w+)\/(\d+)-(\d+)\/?$/.exec(pathname);
  if (reader?.[1] && reader[2] && reader[3]) {
    const total = reader[2] === "900001" ? STRESS_PAGE_COUNT : 60;
    return readerPage(reader[1], reader[2], Number(reader[3]), total);
  }
  // Any other gallery, such as a card in a listing, shows the plain gallery fixture.
  return /^\/g\/\d+\/[0-9a-f]+\/$/i.test(pathname)
    ? Bun.file(`${ROOT}/test/fixtures/gallery.html`).text()
    : null;
}

/** Point a fixture at this server and boot the userscript ahead of the page's own markup. */
function decorate(html: string, _url: URL, request: Request): string {
  const signedIn = (request.headers.get("cookie") ?? "").includes(MEMBER_COOKIE);
  const session = signedIn
    ? html
    : html
        .replace(/<div id="fav">\s*<div[^>]*>[^<]*<\/div>\s*<\/div>/, '<div id="fav"></div>')
        .replace(/(<a id="favoritelink"[^>]*>)[^<]*</, "$1Add to Favorites<");
  const local = session
    .replace(/https:\/\/(?:img\.example|ehgt\.org)\//g, `${INDEX}/img/`)
    .replace(/\b(href|src)="https:\/\/(?:e-hentai|exhentai)\.org(?=[/"])/g, '$1="');
  const boot = `<script src="${INDEX}/shim.js"></script><script src="${INDEX}/better-eh.user.js"></script>`;
  // Some fixtures are bare fragments; they need the document the site would have sent.
  return /<html[^>]*>/.test(local)
    ? local.replace(/<html[^>]*>/, `$&${boot}`)
    : `<!doctype html>${boot}${local}`;
}

/** `--port <n>`, `--port=<n>` or `PORT=<n>`, else 8090 so `bun run dev` can keep 8080. */
function port(): number {
  const args = process.argv.slice(2);
  const flag = args.findIndex((arg) => arg === "--port" || arg.startsWith("--port="));
  const raw =
    flag === -1 ? (process.env.PORT ?? "8090") : (args[flag]?.split("=")[1] ?? args[flag + 1]);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value >= 65_536) {
    throw new Error(`Invalid port: ${raw ?? "(missing)"}`);
  }
  return value;
}

const server = startFixtureServer({
  port: port(),
  resolve,
  decorate,
  headers: { "content-security-policy": CONTENT_POLICY, "cache-control": "no-store" },
});

console.log(`Preview running at http://127.0.0.1:${server.port}${INDEX}`);
