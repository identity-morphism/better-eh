import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { ParseMismatchError } from "../../src/parse/errors";
import { DEFAULT_SETTINGS, getSettings, updateSettings } from "../../src/settings";
import { LoginRequiredError } from "../../src/transport/errors";
import { parseDocument } from "../parse-dom";
import { installDom } from "../ui/dom";

interface DocumentCall {
  url: string;
  fresh: boolean;
}

const documentCalls: DocumentCall[] = [];
let documentFixture: Document | null = null;

// The loader is the only dependency that touches the network here; replacing it keeps these tests
// on the favorites contract (request bodies, folder parsing, notes) instead of the loader's cache.
void mock.module("../../src/transport/loader", () => ({
  loader: {
    document: (url: string, options?: { fresh?: boolean }) => {
      documentCalls.push({ url, fresh: options?.fresh === true });
      if (documentFixture === null) {
        return Promise.reject(new Error(`no document for ${url}`));
      }
      return Promise.resolve({ doc: documentFixture, url });
    },
  },
}));

// The loader mock must be registered before favorites evaluates its static import, so this
// boundary import cannot be static even though the specifier is known here.
const { deleteFavorites, getFavoriteNote, getFolders, moveFavorites, setFavorite } =
  await import("../../src/data/favorites");

interface PostCall {
  url: string;
  method: string;
  body: URLSearchParams;
  contentType: string;
}

const calls: PostCall[] = [];
const originalFetch = globalThis.fetch;
const originalInterval = getSettings().netIntervalMs;

let responseBody = "";
let responseStatus = 200;

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

beforeEach(() => {
  installDom("https://e-hentai.org/");
  updateSettings({ ...DEFAULT_SETTINGS, netIntervalMs: 0 });
  documentCalls.length = 0;
  documentFixture = null;
  calls.length = 0;
  responseBody = "Favorites updated";
  responseStatus = 200;

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const body =
      init?.body instanceof URLSearchParams
        ? init.body
        : new URLSearchParams(typeof init?.body === "string" ? init.body : "");
    calls.push({
      url: requestUrl(input),
      method: init?.method ?? "GET",
      body,
      contentType: new Headers(init?.headers).get("content-type") ?? "",
    });
    return Promise.resolve(
      new Response(responseBody, {
        status: responseStatus,
        headers: { "content-type": "text/html" },
      }),
    );
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

afterAll(() => {
  updateSettings({ netIntervalMs: originalInterval });
});

function signedIn(id = 42): void {
  document.cookie = `ipb_member_id=${id}`;
}

const GALLERY = { gid: "101", token: "aaaa" };

describe("favorite folders", () => {
  test("a tab without a session reads no folders and makes no request", async () => {
    await expect(getFolders()).resolves.toEqual([]);
    expect(documentCalls).toHaveLength(0);
  });

  test("labels empty slots and keeps the folder colours by slot", async () => {
    signedIn();
    documentFixture = parseDocument(
      '<html><body><input name="favorite_0" value="  Good stuff  ">' +
        '<input name="favorite_2" value="Read later">' +
        '<input name="favorite_9" value="">' +
        '<input name="favorite_10" value="Ignored"></body></html>',
    );

    const folders = await getFolders();

    expect(documentCalls).toHaveLength(1);
    expect(documentCalls[0]?.url).toBe("https://e-hentai.org/uconfig.php");
    expect(folders.map((folder) => [folder.slot, folder.name, folder.color])).toEqual([
      [0, "Good stuff", "#c8c8c8"],
      [1, "Folder 1", "#ff7b7b"],
      [2, "Read later", "#ffb057"],
      [3, "Folder 3", "#ffe066"],
      [4, "Folder 4", "#7ee787"],
      [5, "Folder 5", "#b6f36b"],
      [6, "Folder 6", "#63e6e2"],
      [7, "Folder 7", "#8fa8ff"],
      [8, "Folder 8", "#c792ea"],
      [9, "Folder 9", "#ff8fd1"],
    ]);
  });

  test("caches folders per account", async () => {
    signedIn(51);
    documentFixture = parseDocument(
      '<html><body><input name="favorite_0" value="First"></body></html>',
    );

    const first = await getFolders();
    const second = await getFolders();
    expect(documentCalls).toHaveLength(1);
    expect(second).toBe(first);

    signedIn(52);
    documentFixture = parseDocument(
      '<html><body><input name="favorite_0" value="Second"></body></html>',
    );
    const other = await getFolders();
    expect(documentCalls).toHaveLength(2);
    expect(other[0]?.name).toBe("Second");
  });

  test("a joiner's abort abandons only its own wait, not the shared read", async () => {
    signedIn();
    documentFixture = parseDocument(
      '<html><body><input name="favorite_0" value="Good stuff"></body></html>',
    );

    const first = getFolders();
    const controller = new AbortController();
    const second = getFolders(controller.signal);
    controller.abort();

    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    expect((await first)[0]).toMatchObject({ slot: 0, name: "Good stuff" });
    expect(documentCalls).toHaveLength(1);
  });

  test("rejects the settings page when it carries no favorite slots", async () => {
    signedIn(53);
    documentFixture = parseDocument("<html><body><form><p>Sign in</p></form></body></html>");

    const failure = await getFolders().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ParseMismatchError);
  });
});

describe("favorite notes", () => {
  test("reads the note from a fresh add-favorite dialog", async () => {
    signedIn();
    documentFixture = parseDocument(
      '<html><body><textarea name="favnote"> remember this </textarea></body></html>',
    );

    await expect(getFavoriteNote(GALLERY)).resolves.toBe(" remember this ");
    expect(documentCalls).toHaveLength(1);
    expect(documentCalls[0]?.fresh).toBe(true);
    expect(documentCalls[0]?.url).toContain("act=addfav");
  });

  test("returns empty text for a tab without a session or without the field", async () => {
    await expect(getFavoriteNote(GALLERY)).resolves.toBe("");
    expect(documentCalls).toHaveLength(0);

    signedIn();
    documentFixture = parseDocument("<html><body><p>No dialog here</p></body></html>");
    await expect(getFavoriteNote(GALLERY)).resolves.toBe("");
  });
});

describe("favorite mutations", () => {
  test("adding a favorite and clearing it post the popup's own fields", async () => {
    signedIn();

    await setFavorite(GALLERY, 3, "keep me");
    expect(calls).toHaveLength(1);
    const add = calls[0];
    expect(add?.method).toBe("POST");
    expect(add?.contentType).toBe("application/x-www-form-urlencoded");
    const addUrl = new URL(add?.url ?? "");
    expect(addUrl.pathname).toBe("/gallerypopups.php");
    expect(addUrl.searchParams.get("gid")).toBe("101");
    expect(addUrl.searchParams.get("t")).toBe("aaaa");
    expect(addUrl.searchParams.get("act")).toBe("addfav");
    expect(add?.body.get("favcat")).toBe("3");
    expect(add?.body.get("favnote")).toBe("keep me");
    expect(add?.body.get("apply")).toBe("Add to Favorites");
    expect(add?.body.get("update")).toBe("1");

    await setFavorite(GALLERY, null);
    const remove = calls[1];
    expect(remove?.body.get("favcat")).toBe("favdel");
    expect(remove?.body.has("apply")).toBe(false);
  });

  test("a mutation needs a signed-in tab", async () => {
    await expect(setFavorite(GALLERY, 0)).rejects.toBeInstanceOf(LoginRequiredError);
    expect(calls).toHaveLength(0);
  });

  test("a login wall answered with HTTP 200 is a failed mutation", async () => {
    signedIn();
    responseBody = '<form method="post"><input type="password" name="pass"></form>';

    await expect(setFavorite(GALLERY, 0)).rejects.toBeInstanceOf(LoginRequiredError);
  });

  test("a success body that merely mentions signing in still applies", async () => {
    signedIn();
    responseBody = "You must sign in to continue.";

    await setFavorite(GALLERY, 0);

    expect(calls).toHaveLength(1);
  });

  test("bulk delete does nothing for an empty selection and repeats each gid otherwise", async () => {
    await deleteFavorites([]);
    expect(calls).toHaveLength(0);

    await deleteFavorites(["11", "12"]);
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]?.url ?? "").pathname).toBe("/favorites.php");
    expect(calls[0]?.body.get("ddact")).toBe("delete");
    expect(calls[0]?.body.getAll("modifygids[]")).toEqual(["11", "12"]);
  });

  test("move validates the folder slot before posting", async () => {
    for (const slot of [-1, 10, 1.5]) {
      await expect(moveFavorites(["11"], slot)).rejects.toBeInstanceOf(RangeError);
    }
    expect(calls).toHaveLength(0);

    await moveFavorites(["11", "12"], 7);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body.get("ddact")).toBe("fav7");
    expect(calls[0]?.body.getAll("modifygids[]")).toEqual(["11", "12"]);
  });
});
