import { beforeEach, describe, expect, test } from "bun:test";

import type { GalleryPost } from "../../src/data/gallery-actions";
import {
  applyMyTag,
  cacheUserTags,
  lookupUserTag,
  massUserTags,
  normalizeWeight,
  preloadUserTags,
  removeUserTag,
  replaceUserTag,
  resetUserTagCache,
  saveTagset,
} from "../../src/data/my-tags";
import type { TagsetState, UserTagState } from "../../src/parse/my-tags";
import type { DocumentOptions, HtmlResponse } from "../../src/transport/loader";
import type { GalleryApiConfig } from "../../src/types";
import { parseDocument } from "../parse-dom";

const CONFIG: GalleryApiConfig = {
  apiUrl: "https://api.e-hentai.org/api.php",
  apiUid: "777",
  apiKey: "key123",
  gid: "123456",
  token: "abcdef1234",
};

const MYTAGS_URL = "https://e-hentai.org/mytags";

function doc(): Document {
  return parseDocument(`
    <div id="usertags_outer">
      <div id="usertag_0">
        <input id="tagwatch_0" type="checkbox">
      </div>
      <div id="usertag_42">
        <div id="tagpreview_42" title="female:entry"></div>
        <input id="tagwatch_42" type="checkbox" checked>
        <input id="taghide_42" type="checkbox">
        <input id="tagcolor_42" value="#ff8800">
        <input id="tagweight_42" value="15">
      </div>
      <div id="usertag_43">
        <div id="tagpreview_43" title="language:english"></div>
        <input id="tagwatch_43" type="checkbox">
        <input id="taghide_43" type="checkbox" checked>
        <input id="tagcolor_43" value="">
        <input id="tagweight_43" value="10">
      </div>
    </div>
  `);
}

/** One saved-tag block per entry, as `/mytags` renders them. */
function tagList(entries: ReadonlyArray<{ id: number; name: string }>): Document {
  return parseDocument(`
    <div id="usertags_outer">
      ${entries
        .map(
          ({ id, name }) => `
        <div id="usertag_${id}">
          <div id="tagpreview_${id}" title="${name}"></div>
          <input id="tagwatch_${id}" type="checkbox">
          <input id="taghide_${id}" type="checkbox">
          <input id="tagcolor_${id}" value="">
          <input id="tagweight_${id}" value="10">
        </div>`,
        )
        .join("")}
    </div>
  `);
}

interface DepsOverrides {
  config?: GalleryApiConfig;
  loadDocument?: (url: string, options: DocumentOptions) => Promise<HtmlResponse>;
  post?: GalleryPost;
  addTag?: (url: string, body: URLSearchParams, signal?: AbortSignal) => Promise<void>;
  existing?: UserTagState;
  signal?: AbortSignal;
}

function deps(overrides: DepsOverrides = {}) {
  return {
    config: CONFIG,
    myTagsUrl: MYTAGS_URL,
    loadDocument: () => Promise.resolve({ doc: doc(), url: MYTAGS_URL }),
    ...overrides,
  };
}

beforeEach(resetUserTagCache);

describe("normalizeWeight", () => {
  test("rounds, clamps and defaults missing or malformed weights", () => {
    expect(normalizeWeight(12.6)).toBe(13);
    expect(normalizeWeight(150)).toBe(99);
    expect(normalizeWeight(-150)).toBe(-99);
    expect(normalizeWeight(0)).toBe(0);
    expect(normalizeWeight(undefined)).toBe(10);
    expect(normalizeWeight(null)).toBe(10);
    expect(normalizeWeight(Number.NaN)).toBe(10);
    expect(normalizeWeight(Number.POSITIVE_INFINITY)).toBe(10);
  });
});

describe("My Tags mutations", () => {
  test("posts one setusertag body per edit and preserves the untouched fields", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const post = (url: string, body: unknown) => {
      calls.push({ url, body });
      return Promise.resolve({});
    };

    await applyMyTag("Female:entry", { watched: true }, deps({ post }));
    await applyMyTag("language:english", { weight: 30 }, deps({ post }));
    await applyMyTag("language:english", { color: "#00ff00" }, deps({ post }));
    await applyMyTag("female:entry", { hidden: true }, deps({ post }));

    expect(calls).toEqual([
      {
        url: CONFIG.apiUrl,
        body: {
          method: "setusertag",
          apiuid: CONFIG.apiUid,
          apikey: CONFIG.apiKey,
          tagid: 42,
          tagwatch: 1,
          taghide: 0,
          tagcolor: "#ff8800",
          tagweight: 15,
        },
      },
      {
        url: CONFIG.apiUrl,
        body: {
          method: "setusertag",
          apiuid: CONFIG.apiUid,
          apikey: CONFIG.apiKey,
          tagid: 43,
          tagwatch: 0,
          taghide: 1,
          tagcolor: "",
          tagweight: 30,
        },
      },
      {
        url: CONFIG.apiUrl,
        body: {
          method: "setusertag",
          apiuid: CONFIG.apiUid,
          apikey: CONFIG.apiKey,
          tagid: 43,
          tagwatch: 0,
          taghide: 1,
          tagcolor: "#00ff00",
          // The previous edit patched the cache, so the weight carries forward like the page would.
          tagweight: 30,
        },
      },
      {
        // Hiding a watched tag clears the watch flag.
        url: CONFIG.apiUrl,
        body: {
          method: "setusertag",
          apiuid: CONFIG.apiUid,
          apikey: CONFIG.apiKey,
          tagid: 42,
          tagwatch: 0,
          taghide: 1,
          tagcolor: "#ff8800",
          tagweight: 15,
        },
      },
    ]);
  });

  test("uses injected existing state without fetching My Tags", async () => {
    const existing: UserTagState = {
      id: 42,
      name: "female:entry",
      watched: true,
      hidden: false,
      color: "#ff8800",
      weight: 15,
    };
    let fetched = false;
    let body: Record<string, unknown> = {};
    const result = await applyMyTag(
      "female:entry",
      { weight: 25 },
      deps({
        existing,
        loadDocument: () => {
          fetched = true;
          throw new Error("the tag list should not be fetched");
        },
        post: (_url: string, payload: unknown) => {
          body = payload as Record<string, unknown>;
          return Promise.resolve({ tagid: existing.id });
        },
      }),
    );

    expect(result).toBe("updated");
    expect(fetched).toBe(false);
    expect(body.tagwatch).toBe(1);
    expect(body.taghide).toBe(0);
    expect(body.tagcolor).toBe("#ff8800");
    expect(body.tagweight).toBe(25);
  });

  test("resolves a cached id without fetching My Tags", async () => {
    cacheUserTags([
      { id: 77, name: "female:entry", watched: false, hidden: false, color: "", weight: 10 },
    ]);
    let fetched = 0;
    const bodies: Array<Record<string, unknown>> = [];

    const result = await applyMyTag(
      "Female:entry",
      { color: "#00ff00" },
      deps({
        loadDocument: () => {
          fetched += 1;
          throw new Error("the cached id should skip the page");
        },
        post: (_url, body) => {
          bodies.push(body as Record<string, unknown>);
          return Promise.resolve({});
        },
      }),
    );

    expect(result).toBe("updated");
    expect(fetched).toBe(0);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ method: "setusertag", tagid: 77, tagcolor: "#00ff00" });
    expect(lookupUserTag("female:entry")?.color).toBe("#00ff00");
  });

  test("refreshes a stale cached id and retries the edit once", async () => {
    cacheUserTags([
      { id: 42, name: "female:entry", watched: true, hidden: false, color: "", weight: 10 },
    ]);
    const fresh = tagList([{ id: 55, name: "female:entry" }]);
    const ids: number[] = [];
    let fetches = 0;

    const result = await applyMyTag(
      "female:entry",
      { watched: true },
      deps({
        loadDocument: () => {
          fetches += 1;
          return Promise.resolve({ doc: fresh, url: MYTAGS_URL });
        },
        post: (_url, body) => {
          // applyMyTag builds this body, so the recorder mirrors its one field under test.
          const posted = body as { tagid: number };
          ids.push(posted.tagid);
          return ids.length === 1
            ? Promise.resolve({ error: "Invalid tag id" })
            : Promise.resolve({});
        },
      }),
    );

    expect(result).toBe("updated");
    expect(fetches).toBe(1);
    expect(ids).toEqual([42, 55]);
    expect(lookupUserTag("female:entry")?.id).toBe(55);
  });

  test("re-adds a cached tag the refreshed list no longer has", async () => {
    cacheUserTags([
      { id: 42, name: "female:entry", watched: true, hidden: false, color: "", weight: 10 },
    ]);
    const empty = tagList([]);
    const added: URLSearchParams[] = [];
    let posts = 0;

    const result = await applyMyTag(
      "female:entry",
      { hidden: true },
      deps({
        loadDocument: () => Promise.resolve({ doc: empty, url: MYTAGS_URL }),
        post: () => {
          posts += 1;
          return Promise.resolve({ error: "Invalid tag id" });
        },
        addTag: (_url, body) => {
          added.push(body);
          return Promise.resolve();
        },
      }),
    );

    expect(result).toBe("added");
    expect(posts).toBe(1);
    const addedBody = added[0];
    if (addedBody === undefined) {
      throw new Error("the tag was not added");
    }
    expect(Object.fromEntries(addedBody)).toMatchObject({
      usertag_action: "add",
      tagname_new: "female:entry",
      taghide_new: "on",
    });
    expect(lookupUserTag("female:entry")).toBeUndefined();
  });

  test("does not retry when the id came from the page just fetched", async () => {
    let fetches = 0;
    let posts = 0;

    await expect(
      applyMyTag(
        "female:entry",
        { watched: true },
        deps({
          loadDocument: () => {
            fetches += 1;
            return Promise.resolve({
              doc: tagList([{ id: 42, name: "female:entry" }]),
              url: MYTAGS_URL,
            });
          },
          post: () => {
            posts += 1;
            return Promise.resolve({ error: "Not gold star" });
          },
        }),
      ),
    ).rejects.toThrow("Could not save tag: Not gold star");

    expect(fetches).toBe(1);
    expect(posts).toBe(1);
  });

  test("adds a tag missing from My Tags through the native form", async () => {
    const calls: Array<{ url: string; body: URLSearchParams }> = [];
    const addTag = (url: string, body: URLSearchParams) => {
      calls.push({ url, body });
      return Promise.resolve();
    };
    const emptyList = () =>
      Promise.resolve({
        doc: parseDocument('<div id="usertags_outer"></div>'),
        url: MYTAGS_URL,
      });

    const results = [
      await applyMyTag("female:entry", { hidden: true }, deps({ loadDocument: emptyList, addTag })),
      await applyMyTag(
        "artist:someone",
        { weight: 42, watched: true },
        deps({ loadDocument: emptyList, addTag }),
      ),
    ];

    expect(results).toEqual(["added", "added"]);
    expect(calls.map((call) => call.url)).toEqual([MYTAGS_URL, MYTAGS_URL]);
    expect(calls.map((call) => Object.fromEntries(call.body))).toEqual([
      {
        usertag_action: "add",
        tagname_new: "female:entry",
        tagweight_new: "10",
        usertag_target: "0",
        taghide_new: "on",
      },
      {
        usertag_action: "add",
        tagname_new: "artist:someone",
        tagweight_new: "42",
        usertag_target: "0",
        tagwatch_new: "on",
      },
    ]);
  });

  test("refreshes the cache after an add so the new tag resolves", async () => {
    let reads = 0;
    const result = await applyMyTag(
      "artist:someone",
      { watched: true },
      deps({
        loadDocument: () => {
          reads += 1;
          return Promise.resolve({
            doc: reads === 1 ? tagList([]) : tagList([{ id: 99, name: "artist:someone" }]),
            url: MYTAGS_URL,
          });
        },
        addTag: () => Promise.resolve(),
      }),
    );

    expect(result).toBe("added");
    expect(reads).toBe(2);
    expect(lookupUserTag("artist:someone")?.id).toBe(99);
  });

  test("does not re-add a caller-supplied row the refreshed list no longer has", async () => {
    const existing: UserTagState = {
      id: 42,
      name: "female:entry",
      watched: true,
      hidden: false,
      color: "",
      weight: 10,
    };
    let adds = 0;

    await expect(
      applyMyTag(
        "female:entry",
        { weight: 20 },
        deps({
          existing,
          loadDocument: () => Promise.resolve({ doc: tagList([]), url: MYTAGS_URL }),
          post: () => Promise.resolve({ error: "Invalid tag id" }),
          addTag: () => {
            adds += 1;
            return Promise.resolve();
          },
        }),
      ),
    ).rejects.toThrow("This tag is no longer in My Tags.");
    expect(adds).toBe(0);
  });

  test("refuses a setusertag endpoint that is not on this site", async () => {
    let posted = false;

    await expect(
      applyMyTag(
        "female:entry",
        { watched: true },
        deps({
          config: { ...CONFIG, apiUrl: "https://api.example.test/api.php" },
          post: () => {
            posted = true;
            return Promise.resolve({});
          },
        }),
      ),
    ).rejects.toThrow("not on this site");
    expect(posted).toBe(false);
  });

  test("reports an API error", async () => {
    await expect(
      applyMyTag(
        "female:entry",
        { watched: true },
        deps({
          post: () => Promise.resolve({ error: "Not gold star" }),
        }),
      ),
    ).rejects.toThrow("Could not save tag: Not gold star");
  });
});

describe("preloadUserTags", () => {
  test("shares one background read and caches it for the session", async () => {
    const calls: DocumentOptions[] = [];
    const loadDocument = (_url: string, options: DocumentOptions) => {
      calls.push(options);
      return Promise.resolve({ doc: doc(), url: MYTAGS_URL });
    };

    const first = preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument });
    const second = preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument });
    expect(second).toBe(first);
    await Promise.all([first, second]);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.priority).toBe("background");
    expect(lookupUserTag("female:entry")).toMatchObject({
      watched: true,
      color: "#ff8800",
    });
    expect(lookupUserTag("language:english")?.hidden).toBe(true);

    await preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument });
    expect(calls).toHaveLength(1);
  });

  test("does not cache a failure, so the next caller retries", async () => {
    let calls = 0;
    const loadDocument = () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error("offline"))
        : Promise.resolve({ doc: doc(), url: MYTAGS_URL });
    };

    await expect(preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument })).rejects.toThrow(
      "offline",
    );
    expect(lookupUserTag("female:entry")).toBeUndefined();

    await preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument });
    expect(calls).toBe(2);
    expect(lookupUserTag("female:entry")?.color).toBe("#ff8800");
  });

  test("resetUserTagCache forgets the loaded session", async () => {
    let calls = 0;
    const loadDocument = () => {
      calls += 1;
      return Promise.resolve({ doc: doc(), url: MYTAGS_URL });
    };

    await preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument });
    resetUserTagCache();
    expect(lookupUserTag("female:entry")).toBeUndefined();

    await preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument });
    expect(calls).toBe(2);
  });
});

const TAGSET: TagsetState = {
  choices: [{ id: "1", label: "Tagset #1 (2)", selected: true }],
  currentId: "1",
  name: "Tagset #1",
  enabled: true,
  color: "#ff8800",
  action: "https://e-hentai.org/mytags?tagset=1",
  fields: [
    { name: "tagset_action", kind: "value", value: "" },
    { name: "tagset_name", kind: "value", value: "" },
    { name: "tagset_enable", kind: "checkbox", value: "on" },
    { name: "tagset_color", kind: "value", value: "#ff8800" },
    { name: "site_marker", kind: "value", value: "keep-me" },
  ],
};

describe("saveTagset", () => {
  test("posts the native update body and preserves unknown fields", async () => {
    const calls: Array<{ url: string; body: URLSearchParams }> = [];
    await saveTagset(
      TAGSET,
      { enabled: false, color: "#00AAFF" },
      {
        post: (url, body) => {
          calls.push({ url, body });
          return Promise.resolve();
        },
      },
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(TAGSET.action);
    expect(Object.fromEntries(calls[0]?.body ?? [])).toEqual({
      tagset_action: "update",
      tagset_name: "",
      tagset_color: "#00aaff",
      site_marker: "keep-me",
    });
    expect(calls[0]?.body.has("tagset_enable")).toBe(false);
  });

  test("renames through the same form and keeps the current toggle and colour", async () => {
    let body = new URLSearchParams();
    await saveTagset(
      TAGSET,
      { name: "Reading queue" },
      {
        post: (_url, next) => {
          body = next;
          return Promise.resolve();
        },
      },
    );

    expect(body.get("tagset_action")).toBe("rename");
    expect(body.get("tagset_name")).toBe("Reading queue");
    expect(body.get("tagset_enable")).toBe("on");
    expect(body.get("tagset_color")).toBe("#ff8800");
    expect(body.get("site_marker")).toBe("keep-me");
  });

  test("emits an empty colour field so the site clears the default", async () => {
    let body = new URLSearchParams();
    await saveTagset(
      TAGSET,
      { color: "" },
      {
        post: (_url, next) => {
          body = next;
          return Promise.resolve();
        },
      },
    );

    expect(body.has("tagset_color")).toBe(true);
    expect(body.get("tagset_color")).toBe("");
  });

  test("does not add an enable field a form never offered", async () => {
    const withoutEnable: TagsetState = {
      ...TAGSET,
      fields: TAGSET.fields.filter((field) => field.name !== "tagset_enable"),
    };
    let body = new URLSearchParams();
    await saveTagset(
      withoutEnable,
      { enabled: true, color: "#ff8800" },
      {
        post: (_url, next) => {
          body = next;
          return Promise.resolve();
        },
      },
    );

    expect(body.has("tagset_enable")).toBe(false);
    expect(body.get("tagset_action")).toBe("update");
  });

  test("rejects a blank name and a malformed colour before posting", async () => {
    let posted = false;
    const post = () => {
      posted = true;
      return Promise.resolve();
    };

    await expect(saveTagset(TAGSET, { name: "   " }, { post })).rejects.toThrow(
      "Enter a tag set name.",
    );
    await expect(saveTagset(TAGSET, { color: "not-a-colour" }, { post })).rejects.toThrow(
      "Use a #rgb or #rrggbb colour, or leave the field empty.",
    );
    expect(posted).toBe(false);
  });
});

describe("replaceUserTag", () => {
  const from: UserTagState = {
    id: 42,
    name: "female:entry",
    watched: true,
    hidden: false,
    color: "#ff8800",
    weight: 15,
  };

  function server(entries: Array<{ id: number; name: string }>) {
    const adds: URLSearchParams[] = [];
    const removes: URLSearchParams[] = [];
    const transports = {
      myTagsUrl: MYTAGS_URL,
      loadDocument: (url: string) => Promise.resolve({ doc: tagList(entries), url }),
      addTag: (_url: string, body: URLSearchParams) => {
        adds.push(body);
        entries.push({ id: 99, name: body.get("tagname_new") ?? "" });
        return Promise.resolve();
      },
      massTag: (_url: string, body: URLSearchParams) => {
        removes.push(body);
        const id = Number(body.getAll("modify_usertags[]")[0]);
        const index = entries.findIndex((entry) => entry.id === id);
        if (index >= 0) {
          entries.splice(index, 1);
        }
        return Promise.resolve();
      },
    };
    return { entries, adds, removes, transports };
  }

  beforeEach(() => {
    cacheUserTags([from]);
  });

  test("adds the new name with the row state, then removes the old entry", async () => {
    const world = server([{ id: 42, name: "female:entry" }]);
    await replaceUserTag(from, "Artist:New Tag", world.transports);

    expect(world.adds[0]?.get("usertag_action")).toBe("add");
    expect(world.adds[0]?.get("tagname_new")).toBe("Artist:New Tag");
    expect(world.adds[0]?.get("tagwatch_new")).toBe("on");
    expect(world.adds[0]?.get("tagcolor_new")).toBe("#ff8800");
    expect(world.adds[0]?.get("tagweight_new")).toBe("15");
    expect(world.removes[0]?.get("usertag_action")).toBe("mass");
    expect(world.removes[0]?.get("usertag_target")).toBe("0");
    expect(world.removes[0]?.getAll("modify_usertags[]")).toEqual(["42"]);
    expect(lookupUserTag("female:entry")).toBeUndefined();
  });

  test("leaves the old tag alone when the add never appears on the page", async () => {
    const world = server([{ id: 42, name: "female:entry" }]);
    world.transports.addTag = () => Promise.resolve();
    await expect(replaceUserTag(from, "artist:new", world.transports)).rejects.toThrow(
      "left untouched",
    );
    expect(world.removes).toHaveLength(0);
    expect(lookupUserTag("female:entry")?.id).toBe(42);
  });

  test("reports an old entry the mass form did not remove", async () => {
    const world = server([{ id: 42, name: "female:entry" }]);
    world.transports.massTag = () => Promise.resolve();
    await expect(replaceUserTag(from, "artist:new", world.transports)).rejects.toThrow(
      "did not apply",
    );
  });

  test("refuses a name that is already saved", async () => {
    cacheUserTags([{ ...from, id: 43, name: "language:english" }]);
    const world = server([{ id: 42, name: "female:entry" }]);
    await expect(replaceUserTag(from, "language:english", world.transports)).rejects.toThrow(
      "already saved",
    );
    expect(world.adds).toHaveLength(0);
  });
});

describe("tag sets", () => {
  function setPage(selected: string, entries: Array<{ id: number; name: string }>): Document {
    return parseDocument(`
      <form id="tagset_form">
        <input name="tagset_action" value="">
        <input name="tagset_name" value="">
        <select>
          <option value="1" ${selected === "1" ? "selected" : ""}>Tagset #1</option>
          <option value="2" ${selected === "2" ? "selected" : ""}>Reading</option>
        </select>
        <input name="tagset_enable" type="checkbox" checked>
        <input name="tagset_color" value="">
      </form>
      <div id="usertags_outer">
        ${entries
          .map(
            ({ id, name }) => `
          <div id="usertag_${id}">
            <div id="tagpreview_${id}" title="${name}"></div>
            <input id="tagwatch_${id}" type="checkbox">
            <input id="taghide_${id}" type="checkbox">
            <input id="tagcolor_${id}" value="">
            <input id="tagweight_${id}" value="10">
          </div>`,
          )
          .join("")}
      </div>
    `);
  }

  test("preloads every tag set so marks are complete", async () => {
    const urls: string[] = [];
    const tags = await preloadUserTags({
      myTagsUrl: MYTAGS_URL,
      loadDocument: (url: string) => {
        urls.push(url);
        const reading = url.includes("tagset=2");
        return Promise.resolve({
          url,
          doc: reading
            ? setPage("2", [{ id: 43, name: "language:english" }])
            : setPage("1", [{ id: 42, name: "female:entry" }]),
        });
      },
    });

    expect(urls).toEqual([MYTAGS_URL, `${MYTAGS_URL}?tagset=2`]);
    expect(tags.map((tag) => tag.id).sort()).toEqual([42, 43]);
    expect(lookupUserTag("language:english")?.id).toBe(43);
  });

  test("a single-set confirmation read does not mark the preload complete", async () => {
    const urls: string[] = [];
    let reads = 0;
    const loadDocument = (url: string) => {
      urls.push(url);
      reads += 1;
      if (reads === 1) {
        // The mass-action confirmation read: the acted id is already gone from the set.
        return Promise.resolve({ doc: tagList([]), url });
      }
      const reading = url.includes("tagset=2");
      return Promise.resolve({
        url,
        doc: reading
          ? setPage("2", [{ id: 43, name: "language:english" }])
          : setPage("1", [{ id: 42, name: "female:entry" }]),
      });
    };

    await massUserTags([42], "0", {
      myTagsUrl: MYTAGS_URL,
      loadDocument,
      massTag: () => Promise.resolve(),
    });
    expect(urls).toEqual([MYTAGS_URL]);

    urls.length = 0;
    await preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument });

    expect(urls).toEqual([MYTAGS_URL, `${MYTAGS_URL}?tagset=2`]);
    expect(lookupUserTag("language:english")?.id).toBe(43);
  });

  test("a failed later set leaves the preload retryable", async () => {
    const urls: string[] = [];
    let failSecond = true;
    const loadDocument = (url: string) => {
      urls.push(url);
      const reading = url.includes("tagset=2");
      if (reading && failSecond) {
        failSecond = false;
        return Promise.reject(new Error("offline"));
      }
      return Promise.resolve({
        url,
        doc: reading
          ? setPage("2", [{ id: 43, name: "language:english" }])
          : setPage("1", [{ id: 42, name: "female:entry" }]),
      });
    };

    await expect(preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument })).rejects.toThrow(
      "offline",
    );

    await preloadUserTags({ myTagsUrl: MYTAGS_URL, loadDocument });

    expect(urls).toEqual([
      MYTAGS_URL,
      `${MYTAGS_URL}?tagset=2`,
      MYTAGS_URL,
      `${MYTAGS_URL}?tagset=2`,
    ]);
    expect(lookupUserTag("language:english")?.id).toBe(43);
  });

  test("moves selected ids and forgets the rows that left the set", async () => {
    cacheUserTags(
      [{ id: 42, name: "female:entry", watched: false, hidden: false, color: "", weight: 10 }],
      "1",
    );
    const bodies: URLSearchParams[] = [];
    await massUserTags([42], "2", {
      myTagsUrl: MYTAGS_URL,
      loadDocument: () => Promise.resolve({ doc: tagList([]), url: MYTAGS_URL }),
      massTag: (_url: string, body: URLSearchParams) => {
        bodies.push(body);
        return Promise.resolve();
      },
    });

    expect(bodies[0]?.get("usertag_action")).toBe("mass");
    expect(bodies[0]?.get("usertag_target")).toBe("2");
    expect(bodies[0]?.getAll("modify_usertags[]")).toEqual(["42"]);
    expect(lookupUserTag("female:entry")).toBeUndefined();
  });

  test("removes a tag through the set that owns it", async () => {
    cacheUserTags(
      [{ id: 43, name: "language:english", watched: false, hidden: false, color: "", weight: 10 }],
      "2",
    );
    const sent: Array<{ url: string; body: URLSearchParams }> = [];
    await removeUserTag("language:english", {
      myTagsUrl: MYTAGS_URL,
      loadDocument: () => Promise.resolve({ doc: tagList([]), url: MYTAGS_URL }),
      massTag: (url: string, body: URLSearchParams) => {
        sent.push({ url, body });
        return Promise.resolve();
      },
    });

    expect(sent[0]?.url).toBe(`${MYTAGS_URL}?tagset=2`);
    expect(sent[0]?.body.getAll("modify_usertags[]")).toEqual(["43"]);
    expect(sent[0]?.body.get("usertag_target")).toBe("0");
  });
});

describe("aborted reads", () => {
  test("applyMyTag propagates the abort instead of reporting a fake update", async () => {
    const controller = new AbortController();
    const failure = new Error("view gone");
    const promise = applyMyTag(
      "female:entry",
      { watched: true },
      deps({
        signal: controller.signal,
        loadDocument: () => {
          controller.abort(failure);
          return Promise.resolve({ doc: doc(), url: MYTAGS_URL });
        },
      }),
    );
    await expect(promise).rejects.toBe(failure);
  });

  test("massUserTags does not purge the cache on an aborted confirmation read", async () => {
    cacheUserTags(
      [{ id: 42, name: "female:entry", watched: true, hidden: false, color: "", weight: 10 }],
      "1",
    );
    const controller = new AbortController();
    const failure = new Error("view gone");
    await expect(
      massUserTags([42], "0", {
        myTagsUrl: MYTAGS_URL,
        signal: controller.signal,
        massTag: () => Promise.resolve(),
        loadDocument: () => {
          controller.abort(failure);
          return Promise.resolve({ doc: doc(), url: MYTAGS_URL });
        },
      }),
    ).rejects.toBe(failure);
    expect(lookupUserTag("female:entry")).toBeDefined();
  });
});
