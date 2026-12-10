/**
 * My Tags mutations: watch, hide, colour and weight a tag.
 *
 * The site stores user tags server-side. Editing an existing tag goes through the `setusertag` JSON
 * API, which needs the numeric user-tag id (only present on `/mytags`). Every `/mytags` load fills
 * a session cache keyed by tag name, so callers can skip that fetch; a cached id that the API
 * rejects is re-read once and retried, and a tag that is not on the list is added through the
 * native `/mytags` form instead.
 */

import type { ApiCredentials } from "../parse/helpers";
import { buildFormBody } from "../parse/helpers";
import type { TagsetField, TagsetState, UserTagState } from "../parse/my-tags";
import { normalizeColor, parseTagset, parseUserTags } from "../parse/my-tags";
import { collapseWhitespace } from "../strings";
import { UserInputError } from "../transport/errors";
import { assertApiOk, postForm, postJson, siteApiUrl } from "../transport/http";
import type { DocumentOptions, HtmlResponse } from "../transport/loader";
import type { GalleryPost } from "./gallery-actions";

const DEFAULT_WEIGHT = 10;

/**
 * Rebuild the native tagset form body.
 *
 * Every parsed control is emitted in document order, with `overrides` replacing its current value.
 * Unknown fields therefore round-trip untouched, the same guarantee `uconfigBody` gives settings.
 */
function tagsetBody(
  fields: readonly TagsetField[],
  overrides: ReadonlyMap<string, string>,
): URLSearchParams {
  // A control the parser did not see (a new site field) still carries the user's chosen action.
  return buildFormBody(fields, overrides, { appendUnseenOverrides: true });
}

/** One tagset edit: a rename, an enable toggle, or a default-colour change. */
export interface TagsetChange {
  /** A display name; its presence selects the native form's `rename` action. */
  name?: string;
  enabled?: boolean;
  /** `null`/`""` clears the default colour. */
  color?: string | null;
}

export interface MyTagSaveDeps {
  /** Transport for the native tagset form; tests inject a recorder. */
  post?: (url: string, body: URLSearchParams, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

export interface MyTagChange {
  watched?: boolean | undefined;
  hidden?: boolean | undefined;
  /** `null` clears the colour; `undefined` keeps it. */
  color?: string | null | undefined;
  /** -99..99; `undefined` keeps the current weight (10 when adding). */
  weight?: number | undefined;
}

/** Transports for My Tags page loads and mutations, and the menu actions that invoke them. */
export interface MyTagTransports {
  /** Fetch the page that holds the saved tag ids; defaults to the shared loader. */
  loadDocument?: ((url: string, options: DocumentOptions) => Promise<HtmlResponse>) | undefined;
  /** Transport for the `setusertag` JSON API. */
  post?: GalleryPost | undefined;
  /** Transport for the native add-form POST. */
  addTag?:
    ((url: string, body: URLSearchParams, signal?: AbortSignal) => Promise<void>) | undefined;
  /** My Tags mutations from the gallery tag menu; omitted on anonymous pages. */
  watchTag?: ((tag: string, watched: boolean) => Promise<void>) | undefined;
  hideTag?: ((tag: string, hidden: boolean) => Promise<void>) | undefined;
  colorTag?: ((tag: string, color: string) => Promise<void>) | undefined;
  removeTag?: ((tag: string) => Promise<void>) | undefined;
}

interface MyTagDeps extends MyTagTransports {
  config: ApiCredentials;
  myTagsUrl: string;
  /** Current tag state; when present the My Tags page is not fetched. */
  existing?: UserTagState | undefined;
  loadDocument: (url: string, options: DocumentOptions) => Promise<HtmlResponse>;
  signal?: AbortSignal | undefined;
}

function normalizeName(name: string): string {
  return collapseWhitespace(name).toLowerCase();
}

/**
 * Saved tags this session has seen, keyed by normalized `namespace:tag`.
 *
 * `/mytags` is the only page that exposes the numeric ids `setusertag` needs, so every page load
 * feeds this cache and the gallery's tag menu can resolve a tag without a fresh fetch.
 */
const userTags = new Map<string, { tag: UserTagState; setId: string }>();

/** The set the site currently shows; new tags and the marks read follow it. */
let currentTagsetId = "1";

/** Whether a full `/mytags` read filled the cache this session. */
let userTagsLoaded = false;

/** The background read in flight, shared so two views cannot open `/mytags` twice. */
let pendingUserTags: Promise<readonly UserTagState[]> | null = null;

/** The `/mytags` address for one set; the site's first set carries no parameter. */
function tagsetUrl(url: string, id: string): string {
  const target = new URL(url);
  if (id === "1") {
    target.searchParams.delete("tagset");
  } else {
    target.searchParams.set("tagset", id);
  }
  return target.href;
}

/** The transports a background `/mytags` read needs; no credentials, because it only reads. */
export interface MyTagLoadDeps {
  loadDocument: (url: string, options: DocumentOptions) => Promise<HtmlResponse>;
  myTagsUrl: string;
}

/**
 * Remember the tags a `/mytags` page listed.
 *
 * Entries merge instead of replacing the map: a `?tagset=` view can list only one set's tags, and
 * the other sets' ids stay valid.
 */
export function cacheUserTags(tags: readonly UserTagState[], tagsetId?: string): void {
  if (tagsetId !== undefined) {
    currentTagsetId = tagsetId;
  }
  for (const tag of tags) {
    const name = normalizeName(tag.name);
    userTags.set(name, { tag, setId: tagsetId ?? userTags.get(name)?.setId ?? currentTagsetId });
  }
}

/** One saved tag's current state, or `undefined` when this session has not loaded `/mytags`. */
export function lookupUserTag(name: string): UserTagState | undefined {
  return userTags.get(normalizeName(name))?.tag;
}

/**
 * Read `/mytags` once in the background and fill the cache for every later chip.
 *
 * Signed-in owned pages call this after rendering, so the visible page is never held up and a
 * second mount joins the same request. Failures are not cached: the next mount retries.
 */
export function preloadUserTags(deps: MyTagLoadDeps): Promise<readonly UserTagState[]> {
  if (userTagsLoaded) {
    return Promise.resolve(Array.from(userTags.values(), (entry) => entry.tag));
  }
  if (pendingUserTags !== null) {
    return pendingUserTags;
  }

  const run = (async (): Promise<readonly UserTagState[]> => {
    const first = await deps.loadDocument(deps.myTagsUrl, {
      priority: "background",
    });
    const tagsets = parseTagset(first.doc, deps.myTagsUrl);
    const current = tagsets?.currentId ?? "1";
    const tags = [...parseUserTags(first.doc)];
    cacheUserTags(tags, current);
    // A saved tag can live in any set; marks are only complete once every choice is read.
    for (const choice of tagsets?.choices ?? []) {
      if (choice.id === current) {
        continue;
      }
      const response = await deps.loadDocument(tagsetUrl(deps.myTagsUrl, choice.id), {
        priority: "background",
      });
      const more = parseUserTags(response.doc);
      cacheUserTags(more, choice.id);
      tags.push(...more);
    }
    userTagsLoaded = true;
    return tags;
  })();
  pendingUserTags = run;
  const settle = (): void => {
    if (pendingUserTags === run) {
      pendingUserTags = null;
    }
  };
  run.then(settle, settle);
  return run;
}

/** Forget every cached id; tests share the module, and a new page load repopulates the cache. */
export function resetUserTagCache(): void {
  userTags.clear();
  currentTagsetId = "1";
  userTagsLoaded = false;
  pendingUserTags = null;
}

/** Round a weight and keep it inside the site's -99..99 range; missing input means 10. */
export function normalizeWeight(weight: number | null | undefined): number {
  if (weight === null || weight === undefined || !Number.isFinite(weight)) {
    return DEFAULT_WEIGHT;
  }
  return Math.min(99, Math.max(-99, Math.round(weight)));
}

async function postTagJson(url: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
  const data = await postJson(url, body, {
    failure: "Tag request failed",
    signal,
  });
  assertApiOk(data, "Could not save tag");
  return data;
}

async function addTagForm(url: string, body: URLSearchParams, signal?: AbortSignal): Promise<void> {
  await postForm(url, body, { failure: "Could not save tag", signal });
}

interface SavedTagNext {
  watched: boolean;
  hidden: boolean;
  color: string;
  weight: number;
}

/** POST one `setusertag` update for an id the page exposed. */
async function saveUserTag(deps: MyTagDeps, id: number, next: SavedTagNext): Promise<void> {
  const post =
    deps.post ??
    ((url: string, body: unknown, signal?: AbortSignal) =>
      postTagJson(url, body, signal ?? deps.signal));
  const data = await post(
    siteApiUrl(deps.config.apiUrl, "Tag request refused"),
    {
      method: "setusertag",
      apiuid: deps.config.apiUid,
      apikey: deps.config.apiKey,
      tagid: id,
      tagwatch: next.watched ? 1 : 0,
      taghide: next.hidden ? 1 : 0,
      tagcolor: next.color,
      tagweight: next.weight,
    },
    deps.signal,
  );
  assertApiOk(data, "Could not save tag");
}

async function readUserTags(
  deps: Pick<MyTagDeps, "loadDocument" | "myTagsUrl" | "signal">,
): Promise<readonly UserTagState[]> {
  const response = await deps.loadDocument(deps.myTagsUrl, { fresh: true, signal: deps.signal });
  if (deps.signal?.aborted) {
    // The caller went away mid-read; propagate the abort instead of a fake empty success.
    throw deps.signal.reason;
  }
  const tags = parseUserTags(response.doc);
  const tagset =
    parseTagset(response.doc, deps.myTagsUrl)?.currentId ??
    new URL(deps.myTagsUrl).searchParams.get("tagset") ??
    "1";
  // One set's read fills the cache but must not mark the preload complete: other sets may
  // still be unread, and only the full sweep in preloadUserTags may set that flag.
  cacheUserTags(tags, tagset);
  return tags;
}

/** Read `/mytags` once, refresh the cache, and return the requested tag's row. */
async function loadUserTag(name: string, deps: MyTagDeps): Promise<UserTagState | undefined> {
  const tags = await readUserTags(deps);
  return tags.find((entry) => normalizeName(entry.name) === name);
}

/**
 * Save the selected tagset through the page's own form.
 *
 * `change.name` selects the native `rename` action; otherwise the request updates the enable flag
 * and default colour. The form's other fields are preserved, and a malformed colour is rejected
 * before the POST.
 */
export async function saveTagset(
  tagset: TagsetState,
  change: TagsetChange,
  deps: MyTagSaveDeps = {},
): Promise<void> {
  const overrides = new Map<string, string>();
  const renaming = change.name !== undefined;
  overrides.set("tagset_action", renaming ? "rename" : "update");

  if (change.name !== undefined) {
    const name = change.name.trim();
    if (name === "") {
      throw new UserInputError("Enter a tag set name.");
    }
    overrides.set("tagset_name", name);
  } else {
    overrides.set("tagset_name", "");
  }

  // A form without the enable control must not gain one through the override fallback.
  const hasEnable = tagset.fields.some((field) => field.name === "tagset_enable");
  if (change.enabled !== undefined && hasEnable) {
    overrides.set("tagset_enable", change.enabled ? "on" : "");
  }

  if (change.color !== undefined) {
    const raw = (change.color ?? "").trim();
    const color = normalizeColor(raw);
    if (raw !== "" && color === "") {
      throw new UserInputError("Use a #rgb or #rrggbb colour, or leave the field empty.");
    }
    overrides.set("tagset_color", color);
  }

  const post =
    deps.post ??
    ((url: string, body: URLSearchParams, signal?: AbortSignal) =>
      postForm(url, body, {
        failure: "Could not save tag set",
        signal,
      }).then(() => undefined));
  await post(tagset.action, tagsetBody(tagset.fields, overrides), deps.signal);
}

/**
 * Apply one change to a tag, adding it when it is not already a user tag.
 *
 * Returns whether the tag was updated in place or added, which callers use for feedback.
 */
export async function applyMyTag(
  tag: string,
  change: MyTagChange,
  deps: MyTagDeps,
): Promise<"updated" | "added"> {
  const name = normalizeName(tag);
  if (name === "") {
    throw new UserInputError("Missing tag name.");
  }

  // The caller's row state and the session cache both skip the `/mytags` fetch. Only a cache miss
  // reads the page; that read also refreshes every cached id.
  const supplied = deps.existing !== undefined;
  let existing = deps.existing ?? lookupUserTag(name);
  const known = existing;
  existing ??= await loadUserTag(name, deps);
  if (deps.signal?.aborted) {
    throw deps.signal.reason;
  }

  if (existing !== undefined) {
    let watched = change.watched ?? existing.watched;
    let hidden = change.hidden ?? existing.hidden;
    // The site treats watch and hide as mutually exclusive; the field just changed wins.
    if (change.watched === true) {
      hidden = false;
    } else if (change.hidden === true) {
      watched = false;
    }
    const next: SavedTagNext = {
      watched,
      hidden,
      color: change.color === undefined ? existing.color : normalizeColor(change.color),
      weight: change.weight === undefined ? existing.weight : normalizeWeight(change.weight),
    };

    try {
      await saveUserTag(deps, existing.id, next);
      userTags.set(name, {
        tag: { id: existing.id, name: existing.name, ...next },
        setId: userTags.get(name)?.setId ?? currentTagsetId,
      });
      return "updated";
    } catch (failure) {
      // A cached id goes stale when the tag is deleted and re-added elsewhere. Re-read once; a
      // vanished tag falls through to the add form, a changed id gets the same edit retried.
      if (known === undefined) {
        throw failure;
      }
      let fresh: UserTagState | undefined;
      try {
        fresh = await loadUserTag(name, deps);
      } catch {
        throw failure;
      }
      if (deps.signal?.aborted) {
        throw failure;
      }
      if (fresh === undefined && supplied) {
        // The caller handed us this row's state; a vanished id means the tag was just removed
        // (renamed or bulk-deleted), so re-adding it would resurrect a tag the user removed.
        throw new Error("This tag is no longer in My Tags.", { cause: failure });
      }
      if (fresh === undefined) {
        userTags.delete(name);
      } else {
        await saveUserTag(deps, fresh.id, next);
        userTags.set(name, {
          tag: { id: fresh.id, name: fresh.name, ...next },
          setId: userTags.get(name)?.setId ?? currentTagsetId,
        });
        return "updated";
      }
    }
  }

  const weight = change.weight === undefined ? DEFAULT_WEIGHT : normalizeWeight(change.weight);
  const body = addTagBody(name, {
    watched: change.watched === true,
    hidden: change.hidden === true,
    color: normalizeColor(change.color),
    weight,
  });
  const add = deps.addTag ?? addTagForm;
  const addUrl = new URL(deps.myTagsUrl).searchParams.has("tagset")
    ? deps.myTagsUrl
    : tagsetUrl(deps.myTagsUrl, currentTagsetId);
  await add(addUrl, body, deps.signal);
  // The add form's response carries no id, and chips/menu state derive from the cache: re-read
  // once so the new tag's mark and Remove item appear without a second user action. A failed
  // refresh keeps the add itself successful; the next preload repopulates the cache.
  await readUserTags(deps).catch(() => undefined);
  return "added";
}

/** Transports for the native My Tags forms (add, mass) and the reads that confirm them. */
export interface MyTagFormDeps {
  myTagsUrl: string;
  loadDocument: (url: string, options: DocumentOptions) => Promise<HtmlResponse>;
  /** Transport for the native add form. */
  addTag?:
    ((url: string, body: URLSearchParams, signal?: AbortSignal) => Promise<void>) | undefined;
  /** Transport for the native mass-action form. */
  massTag?:
    ((url: string, body: URLSearchParams, signal?: AbortSignal) => Promise<void>) | undefined;
  signal?: AbortSignal | undefined;
}

/** The native add-form body for one new tag with the given state. */
function addTagBody(
  name: string,
  state: { watched: boolean; hidden: boolean; color: string; weight: number },
): URLSearchParams {
  const body = new URLSearchParams({
    usertag_action: "add",
    tagname_new: name,
    tagweight_new: String(state.weight),
    usertag_target: "0",
  });
  if (state.watched) {
    body.set("tagwatch_new", "on");
  }
  if (state.hidden) {
    body.set("taghide_new", "on");
  }
  if (state.color !== "") {
    body.set("tagcolor_new", state.color);
  }
  return body;
}

/** The mass form needs every `*_new` field, even when it only moves or removes ids. */
function massTagBody(ids: readonly number[], target: string): URLSearchParams {
  const body = new URLSearchParams({
    usertag_action: "mass",
    tagname_new: "",
    tagcolor_new: "",
    tagweight_new: "10",
    usertag_target: target,
  });
  for (const id of ids) {
    body.append("modify_usertags[]", String(id));
  }
  return body;
}

async function massTagForm(
  url: string,
  body: URLSearchParams,
  signal?: AbortSignal,
): Promise<void> {
  await postForm(url, body, { failure: "Could not update tags", signal });
}

/**
 * Move or remove saved tags through the site's mass form.
 *
 * `target` is the destination set id, or "0" to remove. The form only acts on ids of the set in
 * `myTagsUrl`, so callers pass the set the ids came from. A fresh read confirms every id left the
 * set; a rejected action throws instead of reporting success.
 */
export async function massUserTags(
  ids: readonly number[],
  target: string,
  deps: MyTagFormDeps,
): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await (deps.massTag ?? massTagForm)(deps.myTagsUrl, massTagBody(ids, target), deps.signal);
  const remaining = await readUserTags(deps);
  const acted = new Set(ids);
  if (remaining.some((entry) => acted.has(entry.id))) {
    throw new Error("The site did not apply the tag action; check My Tags on the site.");
  }
  for (const [name, cached] of userTags) {
    if (acted.has(cached.tag.id)) {
      userTags.delete(name);
    }
  }
}

/**
 * Remove one saved tag, wherever its set is.
 *
 * The gallery menu knows the tag by name only, so a cache miss reads `/mytags` (every set) once.
 */
export async function removeUserTag(
  tag: string,
  deps: MyTagLoadDeps & { massTag?: MyTagFormDeps["massTag"]; signal?: AbortSignal },
): Promise<void> {
  const name = normalizeName(tag);
  let existing = lookupUserTag(name);
  if (existing === undefined) {
    await preloadUserTags(deps);
    existing = lookupUserTag(name);
  }
  if (existing === undefined) {
    throw new Error("This tag is not in My Tags.");
  }
  const tagset = userTags.get(name)?.setId ?? currentTagsetId;
  await massUserTags([existing.id], "0", {
    ...deps,
    myTagsUrl: tagsetUrl(deps.myTagsUrl, tagset),
  });
}

/**
 * Change a saved tag's name.
 *
 * EH has no rename call, so this adds the new name with the row's state, confirms it on a fresh
 * `/mytags` read, and only then removes the old entry through the mass form. A failure at either
 * confirmation point leaves the old tag in place, or says that it still needs a manual removal.
 */
export async function replaceUserTag(
  from: UserTagState,
  to: string,
  deps: MyTagFormDeps,
): Promise<void> {
  const name = collapseWhitespace(to).trim();
  if (name === "") {
    throw new UserInputError("Enter a tag name.");
  }
  if (normalizeName(name) === normalizeName(from.name)) {
    return;
  }
  if (lookupUserTag(name) !== undefined) {
    throw new UserInputError(`"${name}" is already saved. Remove one of them on the site first.`);
  }

  const addBody = addTagBody(name, {
    watched: from.watched,
    hidden: from.hidden,
    color: from.color,
    weight: from.weight,
  });
  await (deps.addTag ?? addTagForm)(deps.myTagsUrl, addBody, deps.signal);

  const added = await readUserTags(deps);
  if (!added.some((entry) => normalizeName(entry.name) === normalizeName(name))) {
    throw new Error("The site did not save the new tag; the old one was left untouched.");
  }

  await massUserTags([from.id], "0", deps);
  userTags.delete(normalizeName(from.name));
}
