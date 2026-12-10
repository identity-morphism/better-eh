import type { TagVoteTransports } from "../data/gallery-actions";
import type { MyTagTransports } from "../data/my-tags";
import type { UserTagState } from "../parse/my-tags";
import type { TagSign } from "../tags/model";
import { buttonEl, el, icon, tagComposerForm } from "./dom";
import { createPendingAction } from "./pending-action";
import { bindPopover, closePopovers, createMenuTracker } from "./popover";
import type { TrackedMenu } from "./popover";
import { SIGN_PRESENTATION } from "./sign-presentation";

/** Callbacks the tag menu invokes. Mutations reject so the panel can report the failure inline. */
export interface TagMenuHandlers extends TagVoteTransports, MyTagTransports {
  /** Apply a sign to the tag in the draft search; `null` when the tag has no search token. */
  add: (token: string, sign: TagSign) => void;
  /** Exact-match search token for this tag, if the page carried one. */
  token: string | null;
  /** The saved My Tags state for this tag, when the marks cache has it. */
  mark?: ((tag: string) => UserTagState | undefined) | undefined;
}

function wikiHref(tag: string): string {
  const name = tag.replace(/^[a-z]+:\s?/i, "").replace(/ /g, "_");
  return `https://ehwiki.org/wiki/${encodeURIComponent(name)}`;
}

/** Namespace and display name of the tag a menu was opened for. */
export interface TagMenuTag {
  ns: string;
  name: string;
}

const tagMenus = createMenuTracker();

/** Open (or close) the per-tag action menu anchored to its trigger. */
export function openTagMenu(
  anchor: HTMLElement,
  tag: TagMenuTag,
  tagHref: string | null,
  handlers: TagMenuHandlers,
  signal: AbortSignal,
): void {
  if (tagMenus.isOpenFor(anchor)) {
    tagMenus.current()?.close();
    return;
  }
  closePopovers();

  const raw = `${tag.ns}:${tag.name}`;
  const saved = handlers.mark?.(raw);
  const divider = (): HTMLElement => el("hr", { class: "tag-menu-divider" });

  const content = el("div", { class: "tag-menu" });
  const error = el("p", { class: "tag-menu-error", role: "alert", hidden: "" });
  const extraButtons: HTMLButtonElement[] = [];
  const buttons = {
    up: buttonEl({ class: "tag-menu-item", text: "Vote up" }),
    down: buttonEl({ class: "tag-menu-item", text: "Vote down" }),
    include: buttonEl({ class: "tag-menu-item", text: SIGN_PRESENTATION[""].action }),
    exclude: buttonEl({ class: "tag-menu-item", text: SIGN_PRESENTATION["-"].action }),
    or: buttonEl({ class: "tag-menu-item", text: SIGN_PRESENTATION["~"].action }),
  };

  const setBusy = (busy: boolean): void => {
    for (const button of [...Object.values(buttons), ...extraButtons]) {
      button.disabled = busy;
    }
  };

  const showError = (message: string): void => {
    error.textContent = message;
    error.hidden = false;
  };

  // The binding exists before the action handlers so they can close their own panel; it opens only
  // after `content` is assembled. `menu` is assigned below, before `binding.open()`, so the
  // dispose closure can forget it by identity.
  let menu: TrackedMenu | null = null;
  const binding = bindPopover(
    anchor,
    () => ({
      content,
      dispose: () => {
        tagMenus.forget(menu);
      },
    }),
    {
      role: "dialog",
      label: `Actions for ${tag.name}`,
      className: "tag-menu-panel",
      autoFocus: true,
    },
    signal,
  );

  const pending = createPendingAction();
  const run = (action: () => Promise<void>, focusTarget: HTMLElement): void => {
    void pending.run({
      run: action,
      signal,
      setBusy: (busy) => {
        if (busy) {
          error.hidden = true;
        }
        setBusy(busy);
      },
      success: () => {
        binding.close();
      },
      // Keep the panel (and any typed tags) so the action can be retried.
      failure: "The action failed.",
      failed: showError,
      // Disabling the action buttons during the request dropped focus to <body>; put it back.
      recover: () => focusTarget,
    });
  };

  buttons.up.addEventListener("click", () => run(() => handlers.vote(raw, 1), buttons.up));
  buttons.down.addEventListener("click", () => run(() => handlers.vote(raw, -1), buttons.down));

  const applySign = (sign: TagSign): void => {
    if (handlers.token === null) {
      return;
    }
    handlers.add(handlers.token, sign);
    binding.close();
  };
  buttons.include.addEventListener("click", () => applySign(""));
  buttons.exclude.addEventListener("click", () => applySign("-"));
  buttons.or.addEventListener("click", () => applySign("~"));

  const { form } = tagComposerForm("field-input", "tag-menu-new", signal, (value, input) =>
    run(() => handlers.addTags(value), input),
  );

  let watchButton: HTMLButtonElement | null = null;
  let hideButton: HTMLButtonElement | null = null;
  if (handlers.watchTag) {
    const watch = buttonEl({
      class: "tag-menu-item",
      text: saved?.watched === true ? "Unwatch tag" : "Watch tag",
    });
    watchButton = watch;
    watch.addEventListener("click", () => {
      const runWatch = handlers.watchTag;
      if (runWatch) {
        run(() => runWatch(raw, saved?.watched !== true), watch);
      }
    });
    extraButtons.push(watch);
  }
  if (handlers.hideTag) {
    const hide = buttonEl({
      class: "tag-menu-item",
      text: saved?.hidden === true ? "Unhide tag" : "Hide tag",
    });
    hideButton = hide;
    hide.addEventListener("click", () => {
      const runHide = handlers.hideTag;
      if (runHide) {
        run(() => runHide(raw, saved?.hidden !== true), hide);
      }
    });
    extraButtons.push(hide);
  }

  const actionRows: HTMLElement[] = [
    el("div", { class: "tag-menu-actions" }, buttons.up, buttons.down),
  ];
  // Watch/hide were pushed first, so they form the My Tags row; colour and remove follow.
  const myTagButtons = extraButtons.filter(
    (button) => button === watchButton || button === hideButton,
  );
  if (myTagButtons.length > 0) {
    actionRows.push(el("div", { class: "tag-menu-actions" }, ...myTagButtons));
  }
  if (handlers.colorTag) {
    const color = el("input", {
      class: "tag-menu-color",
      type: "color",
      value: saved?.color || "#ff8800",
      "aria-label": "Tag highlight colour",
      title: "Highlight colour",
    });
    const apply = buttonEl({ class: "tag-menu-item", text: "Apply colour" });
    extraButtons.push(apply);
    apply.addEventListener("click", () => {
      const runColor = handlers.colorTag;
      if (runColor) {
        run(() => runColor(raw, color.value), apply);
      }
    });
    actionRows.push(el("div", { class: "tag-menu-actions" }, color, apply));
  }
  if (handlers.removeTag && saved !== undefined) {
    const remove = buttonEl({ class: "tag-menu-item", text: "Remove from My Tags" });
    remove.addEventListener("click", () => {
      const runRemove = handlers.removeTag;
      if (runRemove) {
        run(() => runRemove(raw), remove);
      }
    });
    extraButtons.push(remove);
    actionRows.push(el("div", { class: "tag-menu-actions" }, remove));
  }
  if (handlers.token !== null) {
    actionRows.push(
      el("div", { class: "tag-menu-actions" }, buttons.include, buttons.exclude, buttons.or),
    );
  }
  content.append(
    el(
      "div",
      { class: "tag-menu-head" },
      el("span", { class: "tag-menu-title", text: tag.name }),
      el("span", { class: "tag-menu-ns", text: tag.ns }),
    ),
    divider(),
    ...actionRows,
  );

  content.append(
    el(
      "div",
      { class: "tag-menu-actions" },
      el("a", { class: "tag-menu-item", href: tagHref, text: "Show tagged galleries" }),
      el(
        "a",
        {
          class: "tag-menu-item justify-between",
          href: wikiHref(tag.name),
          "data-native": "",
          target: "_blank",
          rel: "noopener",
        },
        "Tag definition",
        icon("external"),
      ),
    ),
    error,
    divider(),
    form,
  );

  menu = tagMenus.track({ anchor, close: () => binding.close(), isOpen: () => binding.isOpen() });
  binding.open();
}
