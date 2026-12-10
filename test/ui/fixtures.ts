import { parsePageFileInfo } from "../../src/parse/viewer";
import type { ListItem, PageData } from "../../src/types";

/** The base result card shared by the list and card tests. */
export function listItem(overrides: Partial<ListItem> = {}): ListItem {
  return {
    href: "/g/111/aaaa/",
    gid: "111",
    token: "aaaa",
    title: {
      leading: [{ text: "[Circle]", type: "artist" }],
      primary: "Alpha",
      secondary: "Extra",
      trailing: [],
    },
    coverSrc: "https://img.example/111.jpg",
    coverSize: { width: 250, height: 353 },
    rating: 4,
    category: { bit: 2, name: "Doujinshi", cls: "ct2", path: "/doujinshi" },
    uploader: "alice74",
    uploaderHref: null,
    posted: "2024-01-01 12:00",
    pages: 10,
    torrentsHref: "https://e-hentai.org/gallerytorrents.php?gid=111&t=aaaa",
    favorite: null,
    ...overrides,
  };
}

/** The base viewer page shared by the reader tests; overrides state only what varies. */
export function pageData(overrides: Partial<PageData> = {}): PageData {
  return {
    viewerUrl: "https://e-hentai.org/s/hash/123456-2",
    pageNum: 2,
    counterText: "2 / 5",
    totalPages: 5,
    galleryTitle: {
      leading: [{ text: "[Circle]", type: "artist" }],
      primary: "A Viewer Title",
      secondary: "Subtitle",
      trailing: [{ text: "[English]", type: "lang" }],
    },
    imgSrc: "https://img.example/pages/2.jpg",
    originalHref: "https://img.example/original/2.png",
    nextHref: "https://e-hentai.org/s/hash/123456-3",
    prevHref: "https://e-hentai.org/s/hash/123456-1",
    firstHref: "https://e-hentai.org/s/hash/123456-1",
    lastHref: "https://e-hentai.org/s/hash/123456-5",
    fileInfo: parsePageFileInfo("1,234 KB :: 800 x 1200"),
    galleryHref: "https://e-hentai.org/g/123456/abcdef1234/",
    nlToken: "777",
    forumHref: "https://forums.e-hentai.org/index.php?showtopic=123",
    searchHref: "https://e-hentai.org/?f_shash=abc123",
    ...overrides,
  };
}

/** The ten favorite-folder inputs `getFolders` reads from the site's user settings page. */
export function favoriteFolderInputs(): string {
  return Array.from(
    { length: 10 },
    (_, slot) => `<input name="favorite_${slot}" value="${slot === 0 ? "Read later" : ""}">`,
  ).join("");
}
