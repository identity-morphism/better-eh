import { numberField } from "../guards";
import { UnexpectedResponseError } from "../transport/errors";
import type { FormPostResult } from "../transport/http";
import {
  assertApiOk,
  isHtmlResponse,
  postForm,
  postJson as postJsonRequest,
  siteApiUrl,
} from "../transport/http";
import type { HtmlResponse } from "../transport/loader";
import { parseHtml } from "../transport/loader";
import type { GalleryApiConfig } from "../types";

/** Response of a successful `rategallery` call. */
interface RatingResult {
  average: number | null;
  votes: number | null;
  /** The rating the signed-in account now holds, in stars. */
  user: number | null;
}

/** Response of a successful `votecomment` call. */
interface CommentVote {
  id: number;
  score: number;
  vote: number;
}

/** Transport for gallery API POSTs; tests inject a recorder. */
export type GalleryPost = (url: string, body: unknown, signal?: AbortSignal) => Promise<unknown>;

/** Optional transport overrides for gallery mutations. */
export interface GalleryActionDeps {
  post?: GalleryPost | undefined;
  /** View lifetime; threaded to the transport so a superseded mutation aborts. */
  signal?: AbortSignal | undefined;
}

/** Comment transports; the view passes overrides and the UI resolves the site defaults. */
export interface CommentTransports extends GalleryActionDeps {
  /**
   * Submit the native comment form; defaults to the real endpoint. Resolves with the gallery page
   * the POST answers with, or `undefined` when the body is not a usable page.
   */
  postComment?:
    | ((url: string, text: string, signal?: AbortSignal) => Promise<HtmlResponse | undefined>)
    | undefined;
  /** Save an edited comment; same response contract as {@link postComment}. */
  editComment?:
    | ((
        url: string,
        commentId: number,
        text: string,
        signal?: AbortSignal,
      ) => Promise<HtmlResponse | undefined>)
    | undefined;
}

/** Vote and batch-add actions the per-tag menu runs. */
export interface TagVoteTransports {
  /** Vote on the raw `namespace:tag` form, or add a comma-separated batch. */
  vote: (tag: string, vote: 1 | -1) => Promise<void>;
  addTags: (tags: string) => Promise<void>;
}

function postJson(url: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
  return postJsonRequest(siteApiUrl(url, "Gallery request refused"), body, {
    failure: "Gallery request failed",
    signal,
  });
}

async function send(
  config: GalleryApiConfig,
  payload: Record<string, unknown>,
  deps: GalleryActionDeps,
): Promise<unknown> {
  const post = deps.post ?? postJson;
  return post(
    config.apiUrl,
    {
      apiuid: config.apiUid,
      apikey: config.apiKey,
      gid: config.gid,
      token: config.token,
      ...payload,
    },
    deps.signal,
  );
}

/**
 * Rate the gallery. `stars` is the visual star count (0.5–5 in half steps); the API receives
 * `rating` on its native 1–10 half-star scale.
 */
export async function rateGallery(
  config: GalleryApiConfig,
  stars: number,
  deps: GalleryActionDeps = {},
): Promise<RatingResult> {
  const rating = Math.min(10, Math.max(1, Math.round(stars * 2)));
  const data = await send(config, { method: "rategallery", rating }, deps);
  assertApiOk(data, "Could not rate gallery");
  return {
    average: numberField(data, "rating_avg"),
    votes: numberField(data, "rating_cnt"),
    user: numberField(data, "rating_usr"),
  };
}

/** Vote a tag up or down. Tag panes and redirects in the response are deliberately ignored. */
export async function voteTag(
  config: GalleryApiConfig,
  tag: string,
  vote: 1 | -1,
  deps: GalleryActionDeps = {},
): Promise<void> {
  const data = await send(config, { method: "taggallery", tags: tag, vote }, deps);
  assertApiOk(data, "Could not vote for tag");
}

/** Vote a gallery comment up or down and return its updated score. */
export async function voteComment(
  config: GalleryApiConfig,
  commentId: number,
  vote: 1 | -1,
  deps: GalleryActionDeps = {},
): Promise<CommentVote> {
  const data = await send(
    config,
    { method: "votecomment", comment_id: commentId, comment_vote: vote },
    deps,
  );
  assertApiOk(data, "Could not vote for comment");

  const id = numberField(data, "comment_id");
  const score = numberField(data, "comment_score");
  const nextVote = numberField(data, "comment_vote");
  if (id === null || score === null || nextVote === null) {
    throw new UnexpectedResponseError(
      config.apiUrl,
      "Could not vote for comment: malformed response",
    );
  }
  return { id, score, vote: nextVote };
}

/**
 * Read the gallery page a comment POST answers with, from the one body read `postForm` made.
 *
 * Throttle classification already happened inside `postForm` (a non-2xx notice rejects there), so a
 * body reaching this point is a page or not: any non-HTML body is not one the comment section can
 * render, so it resolves `undefined` and the caller refetches.
 */
function readCommentPage(result: FormPostResult, fallbackUrl: string): HtmlResponse | undefined {
  if (!isHtmlResponse(result, result.text)) {
    return undefined;
  }
  return {
    doc: parseHtml(result.text),
    url: result.url === "" ? fallbackUrl : result.url,
  };
}

/** Replace an existing comment's body through the same native form endpoint. */
export async function editComment(
  url: string,
  commentId: number,
  text: string,
  signal?: AbortSignal,
): Promise<HtmlResponse | undefined> {
  const result = await postForm(
    url,
    new URLSearchParams({ commenttext_edit: text, edit_comment: String(commentId) }),
    { failure: "Comment edit failed", signal },
  );
  return readCommentPage(result, url);
}

/** Post a gallery comment through the native form endpoint. */
export async function postComment(
  url: string,
  text: string,
  signal?: AbortSignal,
): Promise<HtmlResponse | undefined> {
  const result = await postForm(url, new URLSearchParams({ commenttext_new: text }), {
    failure: "Comment post failed",
    signal,
  });
  return readCommentPage(result, url);
}
