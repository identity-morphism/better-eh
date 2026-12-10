import { expect, test } from "bun:test";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { ReleaseCheckError, verifyRelease } from "../../scripts/verify-release";

const VERSION = "1.1.1";

/**
 * The public endpoints as literals, not the script's `RELEASE_URLS`: a fake built from the script's
 * own constants would keep serving a wrong address and the test could not catch it.
 */
const ENDPOINTS = {
  raw: "https://raw.githubusercontent.com/identity-morphism/better-eh/master",
  cdn: "https://cdn.jsdelivr.net/gh/identity-morphism/better-eh@master",
  latest:
    "https://github.com/identity-morphism/better-eh/releases/latest/download/better-eh.user.js",
  sleazy: "https://sleazyfork.org/en/scripts/606064-better-eh/code.user.js",
} as const;

interface Reply {
  status?: number;
  body?: string | Uint8Array;
  cors?: boolean;
  throws?: boolean;
}

function header(version: string): string {
  return `// ==UserScript==\n// @version ${version}\n// @updateURL ${ENDPOINTS.latest}\n// ==/UserScript==\n`;
}

function fakeFetch(replies: Record<string, Reply>): typeof fetch {
  return ((input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const reply = replies[url];
    if (reply === undefined) {
      return Promise.resolve(new Response("not found", { status: 404 }));
    }
    if (reply.throws === true) {
      return Promise.reject(new Error("offline"));
    }
    const headers = new Headers();
    if (reply.cors !== false) {
      headers.set("access-control-allow-origin", "*");
    }
    const body = reply.body ?? "";
    return Promise.resolve(
      new Response(body instanceof Uint8Array ? body.slice() : body, {
        status: reply.status ?? 200,
        headers,
      }),
    );
  }) as typeof fetch;
}

async function goodReplies(): Promise<Record<string, Reply>> {
  const replies: Record<string, Reply> = {};
  const indexBytes = new Uint8Array(
    await Bun.file(join(import.meta.dir, "../../assets/tag-index.txt.gz")).arrayBuffer(),
  );
  const countsBytes = new Uint8Array(
    await Bun.file(join(import.meta.dir, "../../assets/tag-counts.txt.gz")).arrayBuffer(),
  );
  for (const base of [ENDPOINTS.raw, ENDPOINTS.cdn]) {
    replies[`${base}/assets/tag-index.txt.gz`] = { body: indexBytes };
    replies[`${base}/assets/tag-counts.txt.gz`] = { body: countsBytes };
  }
  replies[ENDPOINTS.latest] = { body: header(VERSION) };
  replies[ENDPOINTS.sleazy] = { body: header("1.0.10") };
  return replies;
}

test("accepts the published set and warns when the listing lags", async () => {
  const warnings: string[] = [];

  await verifyRelease(
    fakeFetch(await goodReplies()),
    VERSION,
    (message) => warnings.push(message),
    () => undefined,
  );

  expect(warnings.join("\n")).toContain("serves 1.0.10");
});

test("rejects an asset without the CORS wildcard", async () => {
  const replies = await goodReplies();
  replies[`${ENDPOINTS.raw}/assets/tag-index.txt.gz`] = { cors: false };

  await expect(
    verifyRelease(
      fakeFetch(replies),
      VERSION,
      () => undefined,
      () => undefined,
    ),
  ).rejects.toBeInstanceOf(ReleaseCheckError);
});

test("rejects a release asset with another version", async () => {
  const replies = await goodReplies();
  replies[ENDPOINTS.latest] = { body: header("1.0.0") };

  await expect(
    verifyRelease(
      fakeFetch(replies),
      VERSION,
      () => undefined,
      () => undefined,
    ),
  ).rejects.toThrow("latest release asset is 1.0.0");
});

test("rejects a release asset still advertising the old raw URL", async () => {
  const replies = await goodReplies();
  replies[ENDPOINTS.latest] = {
    body: `// ==UserScript==\n// @version ${VERSION}\n// @updateURL ${ENDPOINTS.raw}/dist/better-eh.user.js\n// ==/UserScript==\n`,
  };

  await expect(
    verifyRelease(
      fakeFetch(replies),
      VERSION,
      () => undefined,
      () => undefined,
    ),
  ).rejects.toThrow("advertises @updateURL");
});

test("keeps the listing advisory when its host is unreachable", async () => {
  const replies = await goodReplies();
  replies[ENDPOINTS.sleazy] = { throws: true };
  const warnings: string[] = [];

  await verifyRelease(
    fakeFetch(replies),
    VERSION,
    (message) => warnings.push(message),
    () => undefined,
  );

  expect(warnings.join("\n")).toContain("could not check");
});

test("rejects an asset whose header source sha differs from the local asset", async () => {
  const replies = await goodReplies();
  const forged = gzipSync(
    "#better-eh-tag-index 1 built=2026-01-02T03:04:05.000Z source=000000000000\n[female]\nentry\n",
  );
  replies[`${ENDPOINTS.raw}/assets/tag-index.txt.gz`] = { body: forged };

  await expect(
    verifyRelease(
      fakeFetch(replies),
      VERSION,
      () => undefined,
      () => undefined,
    ),
  ).rejects.toThrow("does not match the local asset");
});

test("warns instead of rejecting when only the CDN asset lags", async () => {
  const replies = await goodReplies();
  const forged = gzipSync(
    "#better-eh-tag-index 1 built=2026-01-02T03:04:05.000Z source=000000000000\n[female]\nentry\n",
  );
  replies[`${ENDPOINTS.cdn}/assets/tag-index.txt.gz`] = { body: forged };
  const warnings: string[] = [];

  await verifyRelease(
    fakeFetch(replies),
    VERSION,
    (message) => warnings.push(message),
    () => undefined,
  );

  expect(warnings.join("\n")).toContain("CDN copy may lag");
});
