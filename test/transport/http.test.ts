import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { getSettings, updateSettings } from "../../src/settings";
import {
  LoginRequiredError,
  RateLimitedError,
  UnexpectedResponseError,
} from "../../src/transport/errors";
import {
  assertApiOk,
  classifyResponse,
  isLoginWall,
  postForm,
  postJson,
} from "../../src/transport/http";
import { net } from "../../src/transport/queue";

/** The site's login page: a session that died between load and submit gets this with HTTP 200. */
const LOGIN_PAGE = `<!doctype html>
<html><body>
  <form method="post" action="https://forums.e-hentai.org/index.php?act=Login&amp;CODE=01">
    <input type="text" name="UserName" />
    <input type="password" name="PassWord" />
    <input type="submit" value="Log me in" />
  </form>
</body></html>`;

const GALLERY_PAGE = `<!doctype html>
<html><body>
  <div id="gdt">Posted</div>
  <a href="https://forums.e-hentai.org/index.php?act=Login">Login</a>
</body></html>`;

/** The body the next queued request returns. */
const reply = { body: GALLERY_PAGE };

const OPTIONS = { failure: "Request failed" } as const;

// The real queue reads these; zero keeps the two posts from waiting on the request interval.
const originalInterval = getSettings().netIntervalMs;

beforeAll(() => {
  updateSettings({ netIntervalMs: 0 });
});

afterAll(() => {
  updateSettings({ netIntervalMs: originalInterval });
});

const originalFetch = globalThis.fetch;

beforeEach(() => {
  // Stub the transport, not `transport/http`: a `mock.module` registration outlives the file and would
  // replace the real functions for every later test in a shared `bun test` process.
  globalThis.fetch = (() => Promise.resolve(new Response(reply.body))) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("login wall detection", () => {
  test("recognises the login form but not a page that merely links to login", () => {
    expect(isLoginWall(LOGIN_PAGE)).toBe(true);
    expect(isLoginWall('<input name="PassWord" type=password>')).toBe(true);
    expect(isLoginWall('<input type = "password" name="PassWord">')).toBe(true);
    expect(isLoginWall(GALLERY_PAGE)).toBe(false);
    expect(isLoginWall("<p>Login to post comments.</p>")).toBe(false);
    expect(isLoginWall('{"error":"not signed in"}')).toBe(false);
  });
});

describe("classifyResponse", () => {
  test("login wins, a non-2xx throttle rejects, a 2xx phrase is only a notice", () => {
    const throttle = "Opening pages too fast; slow down.";
    expect(classifyResponse(200, GALLERY_PAGE)).toBe("ok");
    expect(classifyResponse(200, LOGIN_PAGE)).toBe("login");
    expect(classifyResponse(200, throttle)).toBe("throttle-notice");
    expect(classifyResponse(509, throttle)).toBe("rate-limit");
    expect(classifyResponse(404, "missing")).toBe("ok");
    // Login precedence holds even when the body also carries the throttle phrase.
    expect(classifyResponse(200, `${LOGIN_PAGE}${throttle}`)).toBe("login");
  });
});

describe("form posts", () => {
  test("resolves a real response and rejects the login wall", async () => {
    reply.body = GALLERY_PAGE;
    globalThis.fetch = (() => {
      const response = new Response(reply.body);
      Object.defineProperty(response, "url", {
        value: "https://e-hentai.org/uconfig.php?done=1",
      });
      return Promise.resolve(response);
    }) as unknown as typeof fetch;

    const result = await postForm(
      "https://e-hentai.org/uconfig.php",
      new URLSearchParams({ apply: "Apply" }),
      OPTIONS,
    );
    expect(result.text).toContain("gdt");
    expect(result.url).toBe("https://e-hentai.org/uconfig.php?done=1");
    expect(result.status).toBe(200);
    expect(result.headers).toBeInstanceOf(Headers);

    reply.body = LOGIN_PAGE;
    await expect(
      postForm(
        "https://e-hentai.org/uconfig.php",
        new URLSearchParams({ apply: "Apply" }),
        OPTIONS,
      ),
    ).rejects.toBeInstanceOf(LoginRequiredError);
  });

  test("a throttle notice rejects as rate limited even on a non-2xx status", async () => {
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response("Opening pages too fast; slow down.", { status: 509 }),
      )) as unknown as typeof fetch;

    await expect(
      postForm(
        "https://e-hentai.org/uconfig.php",
        new URLSearchParams({ apply: "Apply" }),
        OPTIONS,
      ),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  test("a throttle phrase on HTTP 200 purges queued work but resolves", async () => {
    const concurrency = getSettings().netConcurrency;
    updateSettings({ netConcurrency: 1 });
    const calls: string[] = [];
    const gate = Promise.withResolvers<Response>();
    const blockerGate = Promise.withResolvers<Response>();
    globalThis.fetch = ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(url);
      if (url.endsWith("/throttle")) {
        return gate.promise;
      }
      return url.endsWith("/blocker") ? blockerGate.promise : Promise.resolve(new Response("ok"));
    }) as unknown as typeof fetch;

    try {
      const post = postForm(
        "https://e-hentai.org/throttle",
        new URLSearchParams({ apply: "Apply" }),
        OPTIONS,
      );
      // A critical blocker queued ahead of the warm takes the freed slot first, so the warm is
      // still queued when the throttle classification purges below critical.
      const blocker = net.fetch("https://e-hentai.org/blocker", { priority: "critical" });
      const warm = net.fetch("https://e-hentai.org/warm", { priority: "prefetch" });
      // Attach the catch before the purge can reject `warm`: awaiting `post` first would
      // leave the rejection unobserved for a tick and fail the file as unhandled.
      const warmResult = warm.catch((failure: unknown) => failure);

      gate.resolve(new Response("Opening pages too fast; slow down.", { status: 200 }));

      // A 2xx body quoting the throttle phrase is a successful response (a just-posted comment
      // can quote it): the mutation lands, only queued speculation is purged.
      const result = await post;
      expect(result.text).toContain("Opening pages too fast");
      const purged = await warmResult;
      expect((purged as Error).name).toBe("RequestPurgedError");

      blockerGate.resolve(new Response("ok"));
      await blocker;
      expect(calls).toEqual(["https://e-hentai.org/throttle", "https://e-hentai.org/blocker"]);
    } finally {
      updateSettings({ netConcurrency: concurrency });
    }
  });

  test("posts carry session credentials, including to the API subdomain", async () => {
    reply.body = GALLERY_PAGE;
    let init: RequestInit | undefined;
    globalThis.fetch = ((_url: unknown, next?: RequestInit) => {
      init = next;
      return Promise.resolve(new Response(reply.body));
    }) as unknown as typeof fetch;

    await postForm(
      "https://api.e-hentai.org/api.php",
      new URLSearchParams({ method: "setusertag" }),
      OPTIONS,
    );

    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("include");
  });
});

describe("json posts", () => {
  test("a non-JSON 2xx body is an unexpected response, not a raw SyntaxError", async () => {
    reply.body = "<html><body>not json</body></html>";
    const error = await postJson("https://api.e-hentai.org/api.php", {}, OPTIONS).catch(
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(UnexpectedResponseError);
    expect((error as UnexpectedResponseError).excerpt).toContain("not json");
  });

  test("a JSON body resolves parsed", async () => {
    reply.body = '{"ok":true}';
    await expect(postJson("https://api.e-hentai.org/api.php", {}, OPTIONS)).resolves.toEqual({
      ok: true,
    });
  });
});

describe("assertApiOk", () => {
  test("a login field is a login wall, an error field carries the failure label", () => {
    expect(() => assertApiOk({ login: 1 }, "Could not save tag")).toThrow(LoginRequiredError);
    expect(() => assertApiOk({ error: "nope" }, "Could not save tag")).toThrow(
      "Could not save tag: nope",
    );
    expect(() => assertApiOk({ ok: true }, "Could not save tag")).not.toThrow();
    expect(() => assertApiOk(null, "Could not save tag")).toThrow(
      "Could not save tag: malformed response",
    );
  });
});
