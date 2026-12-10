import type { ArchiveOption } from "../parse/archive";
import { parseArchiveDownloadHref } from "../parse/archive";
import { UnexpectedResponseError } from "../transport/errors";
import { postForm } from "../transport/http";
import { parseHtml } from "../transport/loader";

/** Loader the archive buttons use; tests inject a fake, production posts through the site form. */
export type StartArchiveDownload = (option: ArchiveOption, signal: AbortSignal) => Promise<string>;

export interface ArchiveDownloadDeps {
  /** Test seam for the POST; production goes through `postForm` like every site mutation. */
  post?: typeof postForm;
  /** Test seam for the confirmation fragment; production uses the browser parser. */
  parseHtml?: (html: string) => Document;
}

/**
 * Submit one archive form and return the URL the site prepared.
 *
 * The POST spends GP, so it only runs for an option that is enabled with a known price
 * (`archiveOptionAvailable`); the caller keeps the native page reachable for unknown prices.
 */
export async function startArchiveDownload(
  option: ArchiveOption,
  signal: AbortSignal,
  deps: ArchiveDownloadDeps = {},
): Promise<string> {
  const body = new URLSearchParams({
    dltype: option.kind === "original" ? "org" : "res",
    dlcheck: option.label,
  });
  const result = await (deps.post ?? postForm)(option.action, body, {
    failure: "Archive request failed",
    signal,
  });
  const html = result.text;
  const doc = (deps.parseHtml ?? parseHtml)(html);
  const href = parseArchiveDownloadHref(doc, option.action);
  if (href === null) {
    throw new UnexpectedResponseError(
      option.action,
      "The site did not return an archive download link.",
    );
  }
  return href;
}
