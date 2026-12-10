/**
 * `/mytags`: the saved user tags with inline editing, plus the form that adds a new one.
 *
 * Writes go through the my-tags data layer. Rendering the page also fills the session tag cache, so
 * rows and the add form already know the saved ids and never re-fetch the page to look one up.
 * Anonymous pages (`apiUid = -1`) and pages without credentials render read-only with an escape
 * hatch to the native page.
 */

import type { MyTagTransports } from "../data/my-tags";
import {
  cacheUserTags,
  massUserTags,
  replaceUserTag,
  saveTagset as saveTagsetRequest,
} from "../data/my-tags";
import type { MyTagsPage, UserTagState } from "../parse/my-tags";
import type { DocumentOptions, PageLoader } from "../transport/loader";
import { loader } from "../transport/loader";
import { el, searchInput } from "../ui/dom";
import { pageScaffold } from "../ui/page-scaffold";
import { countText } from "../ui/text";
import { showToast } from "../ui/toast";
import type { ViewContext } from "./context";
import type { TagInputs } from "./my-tags-fields";
import { readOnlyNote, syncTagInputs, writableApi } from "./my-tags-fields";
import { buildAddForm, buildBulkBar, createRowBuilder } from "./my-tags-panels";
import type { SaveTagset } from "./my-tags-tagset";
import { tagsetPanel } from "./my-tags-tagset";

export type { SaveTagset } from "./my-tags-tagset";

export interface MyTagsViewDeps extends MyTagTransports {
  /**
   * Document loader backing `loadDocument` when no transport is injected; defaults to the shared
   * loader.
   */
  document?: PageLoader["document"];
  /** Transport for the tagset form; defaults to the native form POST. */
  saveTagset?: SaveTagset;
  /** Transport for the native mass form; defaults to the real POST. */
  massTag?: (url: string, body: URLSearchParams, signal?: AbortSignal) => Promise<void>;
  /** Transport for changing a row's tag name; defaults to the add-then-remove round trip. */
  replaceTag?: (from: UserTagState, to: string, signal: AbortSignal) => Promise<void>;
  /** Transport for the bulk bar; defaults to the mass form round trip. */
  massTags?: (ids: readonly number[], target: string, signal: AbortSignal) => Promise<void>;
}

/** Render `/mytags`: filter, add form, and one editable row per saved tag. */
export function renderMyTags(
  host: HTMLElement,
  data: MyTagsPage,
  ctx: ViewContext,
  deps?: MyTagsViewDeps,
): void {
  const api = writableApi(data);
  // The page just told us every saved tag's id; the add form and the gallery's tag menu reuse it.
  cacheUserTags(data.tags, data.tagsets?.currentId);
  const documentLoader = deps?.document ?? ((url, options) => loader.document(url, options));
  const load =
    deps?.loadDocument ?? ((url: string, options: DocumentOptions) => documentLoader(url, options));

  const filter = searchInput({
    class: "field-input my-tags-filter",
    placeholder: "Filter tags",
    "aria-label": "Filter tags",
  });
  const toolbar = el(
    "div",
    { class: "my-tags-toolbar" },
    el("label", { class: "field my-tags-filter-field" }, el("span", { text: "Filter" }), filter),
  );

  const list = el("div", { class: "my-tags-list" });
  const noMatch = el("p", {
    class: "my-tags-no-match",
    text: "No tags match this filter.",
  });
  noMatch.hidden = true;

  // The rows never change after render, so the filter walks this snapshot instead of querying the
  // DOM for every keystroke.
  const filterable: Array<{ row: HTMLElement; nameLower: string }> = [];
  const filterRows = (): void => {
    const needle = filter.value.trim().toLowerCase();
    let shown = 0;
    for (const { row, nameLower } of filterable) {
      const match = needle === "" || nameLower.includes(needle);
      row.hidden = !match;
      if (match) {
        shown += 1;
      }
    }
    noMatch.hidden = needle === "" || shown > 0 || data.tags.length === 0;
  };
  filter.addEventListener("input", filterRows, { signal: ctx.signal });

  const dirtyChecks = new Map<string, () => boolean>();
  ctx.setLeaveGuard(() => ![...dirtyChecks.values()].some((check) => check()));

  // A reload rebuilds the page and would discard the unsaved edits the leave guard protects;
  // skip it (saying so) while any row other than the one just saved is dirty.
  const reloadUnlessOtherDirty = (exceptKey?: string): void => {
    for (const [key, check] of dirtyChecks) {
      if (key !== exceptKey && check()) {
        showToast("Done. Unsaved edits on other rows were kept — reload the page when ready.");
        return;
      }
    }
    ctx.reload();
  };

  // One in-flight mutation per row, shared by Save/Change, and bulk actions wait for them:
  // a rename or delete landing mid-save must not resurrect the row.
  const mutatingTags = new Set<number>();

  // Row state is rebuilt on every render, but the controls and save handlers are looked up through
  // the list, so a page of saved tags costs two listeners instead of three or four per row.
  const rowInputs = new WeakMap<HTMLElement, TagInputs>();
  const rowSaves = new WeakMap<HTMLElement, () => Promise<void>>();
  list.addEventListener(
    "change",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      const row = target.closest<HTMLElement>(".my-tags-row");
      const inputs = row === null ? undefined : rowInputs.get(row);
      if (inputs !== undefined) {
        syncTagInputs(inputs, api === null);
      }
    },
    { signal: ctx.signal },
  );
  list.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      if (target.closest(".my-tags-save") === null) {
        return;
      }
      const row = target.closest<HTMLElement>(".my-tags-row");
      if (row !== null) {
        void rowSaves.get(row)?.();
      }
    },
    { signal: ctx.signal },
  );

  const replaceTag =
    deps?.replaceTag ??
    ((from: UserTagState, to: string, signal: AbortSignal) =>
      replaceUserTag(from, to, {
        myTagsUrl: data.url,
        loadDocument: load,
        addTag: deps?.addTag,
        massTag: deps?.massTag,
        signal,
      }));
  const massTags =
    deps?.massTags ??
    ((ids: readonly number[], target: string, signal: AbortSignal) =>
      massUserTags(ids, target, {
        myTagsUrl: data.url,
        loadDocument: load,
        massTag: deps?.massTag,
        signal,
      }));

  const bulkBar = buildBulkBar({
    choices: data.tagsets?.choices ?? [],
    currentId: data.tagsets?.currentId,
    editable: api !== null,
    list,
    signal: ctx.signal,
    isMutating: (id) => mutatingTags.has(id),
    run: massTags,
    onDone: () => reloadUnlessOtherDirty(),
  });
  const buildRow = createRowBuilder({
    credentials: api,
    pageUrl: data.url,
    signal: ctx.signal,
    load,
    post: deps?.post,
    addTag: deps?.addTag,
    replaceTag,
    bulkBusy: () => bulkBar.busy(),
    mutatingTags,
    onReload: (exceptKey) => reloadUnlessOtherDirty(exceptKey),
    registerInputs: (row, inputs) => {
      rowInputs.set(row, inputs);
    },
    registerSave: (row, save) => {
      rowSaves.set(row, save);
    },
    registerDirty: (key, check) => {
      dirtyChecks.set(key, check);
    },
  });

  for (const tag of data.tags) {
    const row = buildRow(tag);
    filterable.push({ row, nameLower: tag.name.toLowerCase() });
    list.append(row);
  }

  const tagsetSection =
    data.tagsets === null
      ? null
      : tagsetPanel(
          data,
          data.tagsets,
          api !== null,
          ctx,
          deps?.saveTagset ??
            ((tagset, change, signal) => saveTagsetRequest(tagset, change, { signal })),
          (key, check) => {
            dirtyChecks.set(key, check);
          },
          () => reloadUnlessOtherDirty("tagset"),
        );
  const page = el("div", { id: "my-tags", class: "my-tags-page" }, tagsetSection, toolbar);
  if (api === null) {
    page.append(readOnlyNote(data));
  } else {
    page.append(
      buildAddForm({
        credentials: api,
        pageUrl: data.url,
        signal: ctx.signal,
        load,
        post: deps?.post,
        addTag: deps?.addTag,
        onAdded: () => reloadUnlessOtherDirty(),
      }),
      bulkBar.node,
    );
  }
  page.append(list);
  if (data.tags.length === 0) {
    page.append(
      el("p", {
        class: "my-tags-empty",
        text: api === null ? "No saved tags." : "No tags yet. Add your first tag above.",
      }),
    );
  }
  page.append(noMatch);

  pageScaffold(host, {
    title: ctx.heading ?? "My Tags",
    summary: [el("span", { class: "my-tags-count", text: countText(data.tags.length, "tag") })],
    signal: ctx.signal,
  });
  host.append(page);
}
