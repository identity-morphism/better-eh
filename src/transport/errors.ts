function hasName(error: unknown, name: string): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === name;
}

/** The request was superseded; no error is due. */
export function isAbortError(error: unknown): boolean {
  return hasName(error, "AbortError");
}

/** The queue's own timeout fired; a background retry treats this like an abort, not a failure. */
function isTimeoutError(error: unknown): boolean {
  return hasName(error, "TimeoutError");
}

/** The load was cancelled or timed out before it could fail; no error is due. */
export function isCancelled(error: unknown): boolean {
  return isAbortError(error) || isTimeoutError(error);
}

/** The reader's own input is missing or invalid; the message says what to fix. */
export class UserInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserInputError";
  }
}

/** The server answered with a non-2xx status. */
export class HttpError extends Error {
  readonly status: number;
  readonly url: string;

  constructor(status: number, url: string, label?: string) {
    super(label === undefined ? `HTTP ${status}` : `${label} (${status}).`);
    this.name = "HttpError";
    this.status = status;
    this.url = url;
  }
}

/** The server answered 2xx with a body that is not the HTML page that was asked for. */
export class UnexpectedResponseError extends Error {
  readonly url: string;
  readonly excerpt: string;

  constructor(url: string, excerpt: string) {
    super(excerpt || `Unexpected response from ${url}`);
    this.name = "UnexpectedResponseError";
    this.url = url;
    this.excerpt = excerpt;
  }
}

/** The site served its login wall (sad panda) instead of the page. */
export class LoginRequiredError extends Error {
  constructor() {
    super("Login required");
    this.name = "LoginRequiredError";
  }
}

/** The site throttled us; `text` carries the notice it answered with. */
export class RateLimitedError extends Error {
  readonly text: string;

  constructor(text: string) {
    super("Rate limited");
    this.name = "RateLimitedError";
    this.text = text;
  }
}

/**
 * The request queue dropped a queued request after a throttle notice.
 *
 * This is deliberately not an `AbortError`: a purge is a real failure the view must report, while
 * an `AbortError` means the caller superseded the request and no error is due.
 */
export class RequestPurgedError extends Error {
  constructor() {
    super("Request purged");
    this.name = "RequestPurgedError";
  }
}
