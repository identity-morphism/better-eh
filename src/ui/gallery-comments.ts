import type { CommentTransports } from "../data/gallery-actions";
import {
  editComment as postCommentEdit,
  postComment as postCommentRequest,
  voteComment,
} from "../data/gallery-actions";
import { isSiteHost } from "../site";
import type { HtmlResponse } from "../transport/loader";
import type { GalleryApiConfig, GalleryComment, GalleryData } from "../types";
import { appendChildren, buttonEl, el } from "./dom";
import { createPendingAction } from "./pending-action";
import { showToast } from "./toast";

/** Transports and defaults for one comment section render. */
export interface CommentSectionDeps extends CommentTransports {
  /**
   * Re-render the comments from the page the mutation answered with, or refetch when the transport
   * returned no usable document.
   */
  refresh: (page?: HtmlResponse) => Promise<void>;
  /** Called after the server accepts a vote, post or edit, so the cached gallery can be refreshed. */
  changed?: () => void;
}

/** Inputs for {@link commentsSection}. */
interface CommentSectionOptions {
  data: GalleryData;
  /** Null on anonymous pages: comments stay readable but cannot be voted on or posted. */
  config: GalleryApiConfig | null;
  deps: CommentSectionDeps;
  signal: AbortSignal;
}

/**
 * The comment body as parsed: text runs as text, link runs as anchors.
 *
 * Off-site links open in a new tab (`noopener` so the target cannot reach back through `window`),
 * while site links stay in-tab so the router keeps them inside the app.
 */
function commentBody(comment: GalleryComment): HTMLElement {
  const body = el("div", { class: "comment-body" });
  for (const segment of comment.segments) {
    if (segment.kind === "text") {
      body.append(segment.text);
      continue;
    }
    let external: boolean;
    try {
      external = !isSiteHost(new URL(segment.href).hostname);
    } catch {
      external = true;
    }
    body.append(
      el(
        "a",
        external
          ? {
              class: "comment-link",
              href: segment.href,
              target: "_blank",
              rel: "noopener noreferrer",
            }
          : { class: "comment-link", href: segment.href },
        segment.text,
      ),
    );
  }
  return body;
}

function scoreText(score: number | null): string {
  if (score === null) {
    return "—";
  }
  return score > 0 ? `+${score}` : String(score);
}

function commentCard(
  comment: GalleryComment,
  config: GalleryApiConfig | null,
  deps: CommentSectionDeps,
  signal: AbortSignal,
  edit: (commentId: number, text: string) => Promise<HtmlResponse | undefined>,
): HTMLElement {
  const card = el("article", {
    class: comment.uploader ? "comment is-uploader" : "comment",
    "data-comment-id": comment.id,
  });
  // The score's live announcement names its comment; the visible number stays bare.
  const scoreValue = el("span", { class: "comment-score-value", text: scoreText(comment.score) });
  const score = el(
    "span",
    { class: "comment-score", "aria-live": "polite" },
    el("span", {
      class: "sr-only",
      text: `Score for comment by ${comment.author || "Anonymous"}: `,
    }),
    scoreValue,
  );
  // No initial `aria-pressed`: the parsed model carries no user vote, so claiming "not pressed"
  // would invent state. The attribute appears only after a vote this session succeeds.
  const up = buttonEl({
    class: "comment-vote comment-vote-up",
    title: "Vote up",
    "aria-label": `Vote up ${comment.author || "comment"}`,
    text: "+",
  });
  const down = buttonEl({
    class: "comment-vote comment-vote-down",
    title: "Vote down",
    "aria-label": `Vote down ${comment.author || "comment"}`,
    text: "−",
  });
  const voteButtons =
    config === null ? null : el("span", { class: "comment-score-wrap" }, score, up, down);
  const head = el(
    "header",
    { class: "comment-head" },
    comment.authorHref
      ? el("a", {
          class: "comment-author",
          href: comment.authorHref,
          text: comment.author || "Anonymous",
        })
      : el("span", { class: "comment-author", text: comment.author || "Anonymous" }),
    comment.uploader ? el("span", { class: "comment-badge", text: "Uploader" }) : "",
    el("span", { class: "comment-posted", text: comment.posted }),
    config === null ? el("span", { class: "comment-score-wrap" }, score) : voteButtons,
  );

  const voting = createPendingAction();
  const cast = (vote: 1 | -1): void => {
    if (config === null) {
      return;
    }
    void voting.run({
      run: () => voteComment(config, comment.id, vote, { post: deps.post }),
      signal,
      setBusy: (busy) => {
        card.classList.toggle("is-busy", busy);
        // Announce the wait on the buttons without disabling them (focus must survive).
        for (const voteButton of [up, down]) {
          if (busy) {
            voteButton.setAttribute("aria-disabled", "true");
          } else {
            voteButton.removeAttribute("aria-disabled");
          }
        }
        if (busy) {
          card.setAttribute("aria-busy", "true");
        } else {
          card.removeAttribute("aria-busy");
        }
      },
      success: (result) => {
        scoreValue.textContent = scoreText(result.score);
        up.setAttribute("aria-pressed", result.vote > 0 ? "true" : "false");
        down.setAttribute("aria-pressed", result.vote < 0 ? "true" : "false");
        deps.changed?.();
      },
      failure: "Something went wrong.",
      failed: (message) => {
        showToast(message);
      },
    });
  };

  if (config !== null) {
    up.addEventListener("click", () => cast(1), { signal });
    down.addEventListener("click", () => cast(-1), { signal });
  }

  const body = commentBody(comment);
  const bodyHost = el("div", { class: "comment-body-host" }, body);

  const editingAction = createPendingAction();
  let editing = false;
  // The saved text lives here, not on the parsed comment: the route cache shares that object,
  // and a refresh that fails must not leave flattened text behind for a history restore.
  let editedText: string | null = null;
  const editButton =
    config !== null && comment.editable
      ? buttonEl({
          class: "comment-edit",
          text: "Edit",
          "aria-label": `Edit comment by ${comment.author || "Anonymous"}`,
        })
      : null;
  if (editButton) {
    head.append(editButton);
    editButton.addEventListener(
      "click",
      () => {
        if (editing) {
          return;
        }
        editing = true;
        editButton.hidden = true;

        const form = el("form", { class: "comment-edit-form" });
        const textarea = el("textarea", {
          class: "field-input comment-input",
          rows: "3",
          "aria-label": `Edit comment by ${comment.author || "Anonymous"}`,
        });
        textarea.value = editedText ?? comment.body;
        const save = buttonEl({ class: "btn btn-small", type: "submit", text: "Save" });
        const cancel = buttonEl({ class: "btn btn-ghost btn-small", text: "Cancel" });
        const status = el("span", { class: "comment-status", role: "status" });
        form.append(
          textarea,
          el("div", { class: "comment-compose-actions" }, save, cancel, status),
        );
        bodyHost.replaceChildren(form);
        if (typeof textarea.focus === "function") {
          textarea.focus();
        }

        const closeEdit = (): void => {
          editing = false;
          editButton.hidden = false;
          bodyHost.replaceChildren(body);
        };

        cancel.addEventListener(
          "click",
          () => {
            closeEdit();
          },
          { signal },
        );
        form.addEventListener(
          "submit",
          (event) => {
            event.preventDefault();
            const text = textarea.value.trim();
            if (text === "") {
              status.textContent = "Comment cannot be empty.";
              return;
            }

            void editingAction.run({
              run: async () => {
                // Read through a closure: after the first check TS narrows `signal.aborted`
                // to false, but the refresh await below can still be aborted meanwhile.
                const aborted = (): boolean => signal.aborted;
                const page = await edit(comment.id, text);
                if (aborted()) {
                  return;
                }
                editedText = text;
                // The saved text is plain until the refresh reparses it, so it renders as one
                // text run here; a bare address in it links again on that reparse.
                body.replaceChildren(document.createTextNode(text));
                editButton.hidden = false;
                editing = false;
                bodyHost.replaceChildren(body);
                showToast("Comment updated");
                deps.changed?.();
                try {
                  await deps.refresh(page);
                } catch (error) {
                  if (!aborted()) {
                    showToast(error instanceof Error ? error.message : "Something went wrong.");
                  }
                }
              },
              signal,
              setBusy: (busy) => {
                save.disabled = busy;
                cancel.disabled = busy;
                save.textContent = busy ? "Saving…" : "Save";
                if (busy) {
                  status.textContent = "Saving…";
                }
              },
              failure: "Something went wrong.",
              failed: (message) => {
                status.textContent = "Save failed.";
                showToast(message);
              },
              // Disabling Save/Cancel drops focus to <body>: a failure returns it to Save,
              // a success (the form is replaced by the body) to the Edit button that returns.
              recover: () => save,
              settle: () => editButton,
            });
          },
          { signal },
        );
      },
      { signal },
    );
  }

  appendChildren(card, [
    head,
    bodyHost,
    comment.votes === null ? null : el("div", { class: "comment-votes", text: comment.votes }),
  ]);
  return card;
}

/** Render the comment list and the native comment composer. */
export function commentsSection(options: CommentSectionOptions): HTMLElement {
  const { data, config, deps, signal } = options;
  const section = el("section", { class: "gallery-comments", "aria-label": "Comments" });
  const list = el("div", { class: "comment-list" });
  const edit = deps.editComment ?? postCommentEdit;
  const postComment = deps.postComment ?? postCommentRequest;

  section.append(
    el("h2", { class: "comments-title", text: `Comments (${data.comments.length})` }),
    list,
  );
  for (const comment of data.comments) {
    list.append(
      commentCard(comment, config, deps, signal, (commentId, text) =>
        edit(data.url, commentId, text, signal),
      ),
    );
  }
  if (data.comments.length === 0) {
    list.append(el("p", { class: "comment-empty", text: "No comments yet." }));
  }

  if (config === null) {
    return section;
  }

  const form = el("form", { class: "comment-composer" });
  const textarea = el("textarea", {
    class: "field-input comment-input",
    name: "commenttext_new",
    rows: "3",
    placeholder: "Add a comment…",
    "aria-label": "New comment",
  });
  const button = buttonEl({ class: "btn btn-small", type: "submit", text: "Post comment" });
  const status = el("span", { class: "comment-status", role: "status" });
  form.append(textarea, el("div", { class: "comment-compose-actions" }, button, status));
  section.append(form);

  const posting = createPendingAction();

  /** Re-render the comments after a post; failure here must not claim the post failed. */
  const refresh = async (page?: HtmlResponse): Promise<void> => {
    status.replaceChildren("Posted. Refreshing…");
    try {
      await deps.refresh(page);
      if (signal.aborted) {
        return;
      }
      status.replaceChildren();
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      status.replaceChildren(
        "Posted, but the page could not refresh. ",
        buttonEl({
          class: "comment-retry",
          text: "Reload",
          onclick: () => {
            void refresh();
          },
        }),
      );
      // The post succeeded but the page did not refresh: put focus on the recovery action so the
      // failure is actionable without hunting for it.
      status.querySelector<HTMLElement>(".comment-retry")?.focus();
      showToast(error instanceof Error ? error.message : "Something went wrong.");
    }
  };

  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      const text = textarea.value.trim();
      if (text === "") {
        return;
      }

      void posting.run({
        run: async () => {
          const page = await postComment(data.url, text, signal);
          if (signal.aborted) {
            return;
          }
          textarea.value = "";
          deps.changed?.();
          await refresh(page);
        },
        signal,
        setBusy: (busy) => {
          // A disabled button loses focus in every browser; the action's guard is the real lock.
          button.textContent = busy ? "Posting…" : "Post comment";
          if (busy) {
            status.textContent = "Posting…";
          }
        },
        failure: "Something went wrong.",
        failed: (message) => {
          status.textContent = "Post failed.";
          showToast(message);
        },
      });
    },
    { signal },
  );

  return section;
}
