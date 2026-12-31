import type { TagVoteTransports } from "../data/gallery-actions";
import type { MyTagTransports } from "../data/my-tags";
import type { UserTagState } from "../parse/my-tags";
import { tagTokenFromHref } from "../parse/query";
import type { SearchTerm, TagSign } from "../tags/model";
import { parseSearchTerms, termIdentity } from "../tags/model";
import type { GalleryApiConfig, GalleryData, TagRef } from "../types";
import { bindContextMenu } from "./action-menu";
import { buttonEl, el, nsClass, tagComposerForm } from "./dom";
import { openTagMenu } from "./gallery-tag-menu";
import { createPendingAction } from "./pending-action";
import { termStateLabel } from "./sign-presentation";
import { showToast } from "./toast";

/** Callbacks the row invokes; mutations reject so the menu can report the failure inline. */
export interface TagRowActions extends TagVoteTransports, MyTagTransports {
  /** URL for a modified click, reflecting the live draft query. */
  href: (token: string, sign: TagSign) => string;
  /** Add, toggle or exclude the tag in the draft query. */
  add: (token: string, sign: TagSign) => void;
  /** Undefined on anonymous pages, which hide the tag menu. */
  config: GalleryApiConfig | null;
  /** My Tags state for a `namespace:tag`; undefined when marks are off or not loaded yet. */
  mark?: (tag: string) => UserTagState | undefined;
  /** The live draft query text that decides each chip's applied state. */
  text: () => string;
}

export interface TagRow {
  readonly element: HTMLElement;
  /** The add-tags control, placed by the caller; null on anonymous pages. */
  readonly composer: HTMLElement | null;
  /** Recompute every link, applied state and My Tags mark against the current draft query. */
  refresh: () => void;
}

/**
 * Display text for a tag group's namespace: a known namespace contributes its id verbatim, an
 * unknown one its raw text verbatim, so labels, `data-tag` keys and My Tags names keep the exact
 * strings the site printed.
 */
function namespaceText(ns: GalleryData["tags"][number]["ns"]): string {
  if (typeof ns === "string") {
    return ns;
  }
  return ns.kind === "known" ? ns.id : ns.raw;
}

/** The tag plus the site's editorial note, for screen readers and the full-string tooltip. */
function tagLabel(tag: TagRef): string {
  return tag.note === null ? tag.name : `${tag.name} — ${tag.note}`;
}

/** Keep the site's original `name | note` string as context ahead of the interaction hint. */
function tagTitle(tag: TagRef, hint: string): string {
  return tag.note === null ? hint : `${tag.name} | ${tag.note} · ${hint}`;
}

/**
 * What a plain click does to a tag already in the query.
 *
 * An included or optional tag is dropped; an excluded tag is flipped back to inclusion. Saying
 * "remove" for every applied state would send excluded terms the wrong way.
 */
function tagHint(match: SearchTerm | undefined, actionsHint: string): string {
  if (match === undefined) {
    return `Click to add to search · Alt-click to exclude · Middle-click for results${actionsHint}`;
  }
  const click = match.sign === "-" ? "Click to include" : "Click to remove";
  const alt = match.sign === "-" ? "Alt-click to remove" : "Alt-click to exclude";
  return `${termStateLabel(match)} · ${click} · ${alt} · Middle-click for results${actionsHint}`;
}

/** A stable signature for one saved tag's decoration, so an unchanged mark writes nothing. */
function markSignature(mark: UserTagState | undefined): string {
  if (mark === undefined) {
    return "";
  }
  return `${mark.color}\u0000${mark.watched ? "w" : ""}${mark.hidden ? "h" : ""}`;
}

/** The spoken and tooltip suffix that says why a chip carries a mark. */
function markNote(mark: UserTagState | undefined): string {
  const states: string[] = [];
  if (mark?.watched === true) {
    states.push("watched");
  }
  if (mark?.hidden === true) {
    states.push("hidden");
  }
  return states.length === 0 ? "" : ` · My Tags: ${states.join(", ")}`;
}

/** Paint the saved colour and state classes onto a chip; an empty mark clears every trace. */
function decorateChip(chip: HTMLElement, mark: UserTagState | undefined): void {
  const color = mark?.color ?? "";
  chip.classList.toggle("is-my-marked", color !== "");
  chip.classList.toggle("is-my-watched", mark?.watched === true);
  chip.classList.toggle("is-my-hidden", mark?.hidden === true);
  if (color === "") {
    chip.style.removeProperty("--tag-mark");
  } else {
    chip.style.setProperty("--tag-mark", color);
  }
}

/**
 * The gallery's tag section: chips, their hover hints and context menus, the touch trigger and the
 * add-tags composer. It owns the chip state, so the gallery only composes it.
 */
export function createTagRow(
  data: GalleryData,
  actions: TagRowActions,
  signal: AbortSignal,
): TagRow | null {
  if (data.tags.length === 0) {
    return null;
  }

  const section = el("section", { class: "tag-section", "aria-label": "Tags" });
  const title = el("h2", { class: "sr-only", text: "Tags" });
  const links: Array<{
    chip: HTMLAnchorElement;
    token: string | null;
    /** Canonical term identity, parsed once; null when the link has no search token. */
    targetIdentity: string | null;
    /** The `namespace:tag` key My Tags is stored under. */
    markName: string;
    tag: TagRef;
    /** Last rendered draft state; `undefined` forces the first refresh to write every attribute. */
    applied: TagSign | null | undefined;
    /** Last rendered mark signature, so an unchanged mark writes nothing. */
    markKey: string;
  }> = [];

  const actionsHint = actions.config === null ? "" : " · Right-click for tag actions";

  const refresh = (): void => {
    // One parse of the draft feeds every chip, and one href per token serves the whole pass.
    const byIdentity = new Map<string, SearchTerm>();
    for (const term of parseSearchTerms(actions.text())) {
      const identity = termIdentity(term);
      if (!byIdentity.has(identity)) {
        byIdentity.set(identity, term);
      }
    }
    const hrefs = new Map<string, string>();
    const hrefFor = (token: string, sign: TagSign): string => {
      const key = `${sign}\u0000${token}`;
      let href = hrefs.get(key);
      if (href === undefined) {
        href = actions.href(token, sign);
        hrefs.set(key, href);
      }
      return href;
    };

    for (const link of links) {
      if (link.token !== null) {
        const href = hrefFor(link.token, "");
        if (link.chip.getAttribute("href") !== href) {
          link.chip.setAttribute("href", href);
        }
      }
      const match = link.targetIdentity === null ? undefined : byIdentity.get(link.targetIdentity);
      const applied = match?.sign ?? null;
      const mark = actions.mark?.(link.markName);
      const markKey = markSignature(mark);
      if (link.applied === applied && link.markKey === markKey) {
        continue;
      }
      link.applied = applied;
      link.markKey = markKey;
      decorateChip(link.chip, mark);
      link.chip.classList.toggle("is-added", match !== undefined);
      link.chip.classList.toggle("is-excluded", match?.sign === "-");
      link.chip.classList.toggle("is-or", match?.sign === "~");
      link.chip.title = tagTitle(link.tag, `${tagHint(match, actionsHint)}${markNote(mark)}`);
      const label = tagLabel(link.tag);
      // The accessible name carries the activation hint too: `title` alone is invisible to
      // touch and keyboard users, and the click/alt/middle-click actions are the chip's point.
      link.chip.setAttribute(
        "aria-label",
        `${label} — ${tagHint(match, actionsHint)}${markNote(mark)}`,
      );
    }
  };

  const composer = (): HTMLElement | null => {
    if (actions.config === null) {
      return null;
    }
    const pending = createPendingAction();
    const { form } = tagComposerForm(
      "field-input tag-add-input",
      "tag-add",
      signal,
      (value, input, submit) => {
        void pending.run({
          run: () => actions.addTags(value),
          signal,
          setBusy: (busy) => {
            // Disabling the focused submit button would drop focus to <body>, and the refresh
            // then has no idea the composer held it. Keep it enabled, announce the wait with
            // `aria-disabled`, and let the pending-action guard reject a second submit.
            submit.textContent = busy ? "Adding…" : "Add tags";
            if (busy) {
              submit.setAttribute("aria-disabled", "true");
            } else {
              submit.removeAttribute("aria-disabled");
            }
          },
          success: () => {
            input.value = "";
          },
          // Keep the text so the action can be retried from the composer.
          failure: "Something went wrong.",
          failed: (message) => {
            showToast(message);
          },
        });
      },
    );
    // Adding tags is rare, so the field stays folded until asked for.
    const open = buttonEl({ class: "tag-add-open", text: "+ Add tag" });
    form.hidden = true;
    open.addEventListener(
      "click",
      () => {
        open.hidden = true;
        form.hidden = false;
        form.querySelector("input")?.focus();
      },
      { signal },
    );
    return el("div", { class: "tag-composer" }, open, form);
  };

  const buildGroup = (group: GalleryData["tags"][number]): HTMLElement => {
    const chips = el("div", { class: "tag-chips" });
    const nsText = namespaceText(group.ns);
    const groupClass = nsClass(nsText);

    for (const tag of group.tags) {
      const token = tag.href === null ? null : tagTokenFromHref(tag.href, data.url);
      const target = token === null ? null : (parseSearchTerms(token)[0] ?? null);
      const chip = el(
        "a",
        {
          class: `tag-chip ${groupClass}`,
          href: token ? actions.href(token, "") : tag.href,
          "data-tag": `${nsText}:${tag.name}`,
          title: tagTitle(
            tag,
            token ? tagHint(undefined, actionsHint) : `Open tag search${actionsHint}`,
          ),
          "aria-label": tag.note === null ? null : tagLabel(tag),
        },
        el("span", { class: "tag-name", text: tag.name }),
        tag.note === null ? null : el("span", { class: "tag-note", text: tag.note }),
      );
      links.push({
        chip,
        token,
        targetIdentity: target === null ? null : termIdentity(target),
        markName: `${nsText}:${tag.name}`,
        tag,
        applied: undefined,
        markKey: "",
      });

      if (token) {
        const sign = (event: MouseEvent): TagSign => (event.altKey ? "-" : "");
        // Modified clicks open a new tab; refresh the href first so it carries draft tags.
        chip.addEventListener(
          "pointerdown",
          (event) => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) {
              chip.setAttribute("href", actions.href(token, sign(event)));
            }
          },
          { signal },
        );
        chip.addEventListener(
          "click",
          (event) => {
            if (event.button !== 0) {
              return;
            }
            if (event.metaKey || event.ctrlKey || event.shiftKey) {
              chip.setAttribute("href", actions.href(token, sign(event)));
              return;
            }
            event.preventDefault();
            actions.add(token, sign(event));
          },
          { signal },
        );
      }

      if (actions.config !== null) {
        // The menu anchors to whoever opened it: the popover syncs `aria-expanded` on its
        // anchor, so the touch trigger (not the chip) must be the anchor when it opens it.
        // The chip itself advertises no popup: its primary activation edits the search.
        let menuAnchor: HTMLElement = chip;
        const openMenu = (): void => {
          openTagMenu(
            menuAnchor,
            { ns: nsText, name: tag.name },
            tag.href,
            {
              vote: actions.vote,
              addTags: actions.addTags,
              add: actions.add,
              token,
              watchTag: actions.watchTag,
              hideTag: actions.hideTag,
              colorTag: actions.colorTag,
              removeTag: actions.removeTag,
              mark: actions.mark,
            },
            signal,
          );
        };
        bindContextMenu(
          chip,
          () => {
            menuAnchor = chip;
            openMenu();
          },
          signal,
        );
        // Touch has no right-click. A visible trigger appears only on coarse/no-hover pointers, so
        // the desktop chip row stays a single line of tags.
        const trigger = buttonEl(
          {
            class: "tag-menu-trigger",
            "aria-label": `Tag actions for ${tag.name}`,
            "aria-haspopup": "dialog",
            "aria-expanded": "false",
            title: "Tag actions",
            onclick: () => {
              menuAnchor = trigger;
              openMenu();
            },
          },
          "⋯",
        );
        chips.append(el("span", { class: "tag-chip-wrap" }, chip, trigger));
      } else {
        chips.append(chip);
      }
    }

    return el(
      "div",
      { class: "tag-row" },
      el("span", { class: `tag-ns ${groupClass}`, text: `${nsText}:` }),
      chips,
    );
  };

  section.append(title);
  for (const group of data.tags) {
    section.append(buildGroup(group));
  }
  refresh();

  return { element: section, composer: composer(), refresh };
}
