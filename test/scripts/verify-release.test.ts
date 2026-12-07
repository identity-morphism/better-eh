import { expect, test } from "bun:test";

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
  body?: string;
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
    return Promise.resolve(
      new Response(reply.body ?? "", { status: reply.status ?? 200, headers }),
    );
  }) as typeof fetch;
}

function goodReplies(): Record<string, Reply> {
  const replies: Record<string, Reply> = {};
  for (const base of [ENDPOINTS.raw, ENDPOINTS.cdn]) {
    replies[`${base}/assets/tag-index.bin`] = { body: "" };
    replies[`${base}/assets/tag-counts.bin`] = { body: "" };
  }
  replies[ENDPOINTS.latest] = { body: header(VERSION) };
  replies[ENDPOINTS.sleazy] = { body: header("1.0.10") };
  return replies;
}

test("accepts the published set and warns when the listing lags", async () => {
  const warnings: string[] = [];

  await verifyRelease(
    fakeFetch(goodReplies()),
    VERSION,
    (message) => warnings.push(message),
    () => undefined,
  );

  expect(warnings.join("\n")).toContain("serves 1.0.10");
});

test("rejects an asset without the CORS wildcard", async () => {
  const replies = goodReplies();
  replies[`${ENDPOINTS.raw}/assets/tag-index.bin`] = { cors: false };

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
  const replies = goodReplies();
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
  const replies = goodReplies();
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
  const replies = goodReplies();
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
