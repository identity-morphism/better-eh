import type { TorrentInfo } from "../parse/gallery-torrents";
import { parseTorrentInfo } from "../parse/gallery-torrents";
import { UnexpectedResponseError } from "../transport/errors";
import { postForm } from "../transport/http";
import { parseHtml } from "../transport/loader";

export type { TorrentInfo } from "../parse/gallery-torrents";
export { parseTorrentInfo } from "../parse/gallery-torrents";

/**
 * Fetch one torrent's details through the page's own form.
 *
 * The response is an HTML fragment when it is the details view, so it is parsed with `DOMParser`
 * rather than the page loader (which expects a full document and caches by URL).
 */
export async function loadTorrentInfo(
  pageUrl: string,
  gtid: string,
  signal?: AbortSignal,
): Promise<TorrentInfo> {
  const result = await postForm(
    pageUrl,
    new URLSearchParams({ gtid, torrent_info: "Information" }),
    {
      failure: "Torrent information request failed",
      signal,
    },
  );
  const doc = parseHtml(result.text);
  const info = parseTorrentInfo(doc, pageUrl);
  if (info === null) {
    throw new UnexpectedResponseError(pageUrl, "The torrent information could not be read.");
  }
  return info;
}
