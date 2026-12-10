import { isRecord, recordField } from "../guards";
import { siteEndpointUrl } from "../site";
import { HttpError, LoginRequiredError, RateLimitedError, UnexpectedResponseError } from "./errors";
import { net } from "./queue";

/** Per-call differences between the site's POSTs. */
export interface FormPostOptions {
  /** Sentence the failure message starts with, e.g. `"Favorite request failed"`. */
  failure: string;
  /** View lifetime; aborts a queued or in-flight request. */
  signal?: AbortSignal | undefined;
}

/** What one POST came back with. `url` is the response's final address (after redirects). */
export interface FormPostResult {
  status: number;
  headers: Headers;
  text: string;
  url: string;
}

/** How a response body reads: the page asked for, the login wall, or a throttle notice. */
export type ResponseKind = "ok" | "login" | "rate-limit" | "throttle-notice";

/**
 * Classify a response body before its status is trusted.
 *
 * The site answers a dead session with HTTP 200 and its login form, so the login check runs on the
 * text alone and first. A throttle phrase on a non-2xx response is a throttle (`rate-limit`: purge
 * and reject). The same phrase on a 2xx page is only a notice (`throttle-notice`): legitimate pages
 * quote it — a gallery comment can contain the very words — so callers purge queued speculation but
 * let the page itself stand or fall by its own markup checks.
 */
export function classifyResponse(status: number, text: string): ResponseKind {
  if (isLoginWall(text)) {
    return "login";
  }
  if (isRateLimitText(text)) {
    return status >= 200 && status < 300 ? "throttle-notice" : "rate-limit";
  }
  return "ok";
}

/**
 * Apply a classified throttle outcome: purge queued speculation below critical and pause it.
 *
 * A `rate-limit` kind also throws `RateLimitedError` (the page itself was refused); a
 * `throttle-notice` on a 2xx page only purges and pauses, because legitimate pages quote the
 * phrase. Every other kind is a no-op. The loader and `post` share this one policy.
 */
export function noteThrottleKind(
  kind: ResponseKind,
  text: string,
  hooks: { purge: () => void; noteThrottled: () => void },
): void {
  if (kind === "rate-limit") {
    hooks.purge();
    hooks.noteThrottled();
    throw new RateLimitedError(text);
  }
  if (kind === "throttle-notice") {
    hooks.purge();
    hooks.noteThrottled();
  }
}

/**
 * Send a POST through the request queue.
 *
 * Every mutation on the site is the same request: session cookie, critical priority, and a
 * classified body: a login wall or a throttle notice rejects before the status is read, and a
 * throttle also purges queued work below critical. The two exported helpers below only choose the
 * body encoding and how the response is read.
 */
async function post(
  url: string,
  body: BodyInit,
  contentType: string,
  options: FormPostOptions,
): Promise<FormPostResult> {
  const raw = await net.fetch(url, {
    priority: "critical",
    signal: options.signal,
    init: {
      method: "POST",
      body,
      credentials: "include",
      headers: { "Content-Type": contentType },
    },
  });

  const kind = classifyResponse(raw.status, raw.text);
  if (kind === "login") {
    throw new LoginRequiredError();
  }
  // A throttle-notice on a 2xx quoting page only purges speculation (the mutation landed and
  // its result stands); noteThrottleKind throws for a refused rate-limit.
  noteThrottleKind(kind, raw.text, {
    purge: () => net.purgeBelow("critical"),
    noteThrottled: () => net.noteThrottled(),
  });
  if (!raw.ok) {
    throw new HttpError(raw.status, url, options.failure);
  }
  return { status: raw.status, headers: raw.headers, text: raw.text, url: raw.url };
}

/**
 * True when the body is the site's login page rather than the result of the mutation. The attribute
 * match tolerates whitespace around `=`, as real-world forms write it.
 */
export function isLoginWall(body: string): boolean {
  return /<input[^>]*\btype\s*=\s*["']?password/i.test(body);
}

/**
 * POST an `application/x-www-form-urlencoded` body through the request queue.
 *
 * The response is returned for callers that have to inspect the body; non-2xx throws.
 */
export function postForm(
  url: string,
  body: URLSearchParams,
  options: FormPostOptions,
): Promise<FormPostResult> {
  return post(url, body, "application/x-www-form-urlencoded", options);
}

/**
 * POST a JSON body through the request queue.
 *
 * The site's gallery and user-tag APIs take JSON where the forms take URL encoding; the parsed body
 * is returned and non-2xx throws.
 */
export async function postJson(
  url: string,
  body: unknown,
  options: FormPostOptions,
): Promise<unknown> {
  const { text } = await post(url, JSON.stringify(body), "application/json", options);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new UnexpectedResponseError(url, text.slice(0, 256));
  }
}

/**
 * Resolve a site API endpoint carried in the page's inline config.
 *
 * The request body carries the session's API key, so the endpoint only counts when it resolves to
 * the site's own domain (the API is a subdomain of it). `refusal` opens the thrown message.
 */
export function siteApiUrl(url: string, refusal: string): string {
  const resolved = siteEndpointUrl(url);
  if (resolved === null) {
    throw new Error(`${refusal}: the endpoint is not on this site.`);
  }
  return resolved.href;
}

/**
 * Turn a failed site API payload into the error the caller surfaces.
 *
 * A dead session can answer 2xx with a `login` field instead of an error, so both shapes throw:
 * `LoginRequiredError` for the login field, and `${failure}: <error>` for a stated failure. A
 * payload that is not a record at all is malformed before either check runs.
 */
export function assertApiOk(data: unknown, failure: string): void {
  if (!isRecord(data)) {
    throw new Error(`${failure}: malformed response`);
  }
  if (recordField(data, "login") !== undefined) {
    throw new LoginRequiredError();
  }
  const error = recordField(data, "error");
  if (typeof error === "string" && error !== "") {
    throw new Error(`${failure}: ${error}`);
  }
}

const LIMIT_PATTERNS = [
  /image viewing limit/i,
  /not have sufficient gp/i,
  /opening pages too fast/i,
  /temporarily banned/i,
  /too many requests/i,
];

/** True when the body is the site's throttling or ban notice rather than a page. */
function isRateLimitText(text: string): boolean {
  return LIMIT_PATTERNS.some((pattern) => pattern.test(text));
}

/** True when the body looks like an HTML document. */
export function isHtmlResponse(response: { readonly headers: Headers }, text: string): boolean {
  const type = response.headers.get("content-type") ?? "";
  return type.includes("html") || /^\s*<(!doctype|html|head|body)/i.test(text);
}
