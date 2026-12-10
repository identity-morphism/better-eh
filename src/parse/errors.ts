/**
 * The site's markup no longer matches what an owned view parses.
 *
 * The app answers this by handing the reader the site's own page instead of an empty view; a real
 * navigation problem is an `HttpError` and stays on the error panel.
 */
export class ParseMismatchError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "ParseMismatchError";
  }
}
