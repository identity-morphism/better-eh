import { beforeEach, describe, expect, test } from "bun:test";

import type { NewsPage } from "../../src/parse/news";
import { parseNews } from "../../src/parse/news";
import { renderNews } from "../../src/views/news";
import { loadFixture } from "../parse-dom";
import { installDom, mountHost, viewContext } from "./dom";

const NEWS_URL = "https://e-hentai.org/news.php";
const parsed = parseNews(await loadFixture("news.html"), NEWS_URL);

function synthetic(overrides: Partial<NewsPage>): NewsPage {
  return { url: NEWS_URL, status: null, changelog: null, entries: [], ...overrides };
}

describe("news view", () => {
  let host: HTMLElement;

  beforeEach(() => {
    installDom(NEWS_URL);
    host = mountHost();
  });

  test("renders the site status and changelog beside the announcements", () => {
    renderNews(host, parsed, viewContext());

    expect(host.querySelector("h1")?.textContent).toBe("News");
    expect(host.querySelector(".list-summary")?.textContent).toBe("Site status and announcements");

    const aside = host.querySelector<HTMLElement>(".news-aside");
    expect(aside?.getAttribute("aria-label")).toBe("Site status and changelog");
    expect(
      [...(aside?.querySelectorAll(".news-title") ?? [])].map((node) => node.textContent),
    ).toEqual(["Site Status", "Site Changelog"]);

    const status = aside?.querySelector<HTMLElement>('[aria-label="Site Status"]');
    const statusLink = status?.querySelector<HTMLAnchorElement>(".news-title-link");
    expect(statusLink?.getAttribute("href")).toBe(
      "https://forums.e-hentai.org/index.php?showtopic=274947",
    );
    // Forum links leave the app; they must not leak the opener.
    expect(statusLink?.getAttribute("target")).toBe("_blank");
    expect(statusLink?.getAttribute("rel")).toBe("nofollow noopener");
    expect(
      [...(status?.querySelectorAll(".news-paragraph") ?? [])].map((node) => node.textContent),
    ).toHaveLength(4);

    const cards = host.querySelectorAll<HTMLElement>(".news-card");
    expect(cards).toHaveLength(2);
    expect(cards[0]?.getAttribute("aria-label")).toBe("New Uploader Servers");
    expect(cards[0]?.querySelector(".news-date")?.textContent).toBe(
      "Posted Wednesday, 30th of September 2026, 06:41 UTC",
    );
    expect(cards[0]?.querySelectorAll(".news-paragraph")).toHaveLength(4);

    const comments = cards[0]?.querySelector<HTMLAnchorElement>(".news-comments");
    expect(comments?.textContent).toBe("Show 25 comments");
    expect(comments?.getAttribute("href")).toBe(
      "https://forums.e-hentai.org/index.php?showtopic=301426",
    );
    expect(comments?.getAttribute("target")).toBe("_blank");
    expect(comments?.getAttribute("rel")).toBe("nofollow noopener");
  });

  test("omits the aside, date and comment link when the data has none", () => {
    renderNews(
      host,
      synthetic({
        entries: [
          {
            title: "Bare title",
            href: null,
            date: "",
            paragraphs: ["Only text"],
            commentsLabel: null,
            commentsHref: null,
          },
          {
            title: "Linked title",
            href: "https://forums.e-hentai.org/index.php?showtopic=1",
            date: "Posted today",
            paragraphs: [],
            commentsLabel: null,
            commentsHref: "https://forums.e-hentai.org/index.php?showtopic=2",
          },
        ],
      }),
      viewContext(),
    );

    expect(host.querySelector(".news-aside")).toBeNull();

    const cards = host.querySelectorAll<HTMLElement>(".news-card");
    expect(cards).toHaveLength(2);

    const bare = cards[0];
    expect(bare?.querySelector(".news-title-link")).toBeNull();
    expect(bare?.querySelector(".news-title")?.textContent).toBe("Bare title");
    expect(bare?.querySelector(".news-date")).toBeNull();
    expect(bare?.querySelector(".news-comments")).toBeNull();
    expect(bare?.querySelector(".news-paragraph")?.textContent).toBe("Only text");

    const linked = cards[1];
    expect(
      linked?.querySelector<HTMLAnchorElement>(".news-title-link")?.getAttribute("target"),
    ).toBe("_blank");
    expect(linked?.querySelector(".news-date")?.textContent).toBe("Posted today");
    // The site supplies a label only when the thread has comments; fall back to the generic one.
    expect(linked?.querySelector(".news-comments")?.textContent).toBe("Comments");
  });

  test("keeps the status column when there are no announcements", () => {
    renderNews(
      host,
      synthetic({
        status: { title: "Site Status", href: null, paragraphs: ["All systems normal."] },
      }),
      viewContext(),
    );

    expect(host.querySelector(".list-summary")?.textContent).toBe("Site status and changelog");
    expect(host.querySelectorAll(".news-section")).toHaveLength(1);
    expect(host.querySelector(".news-list")).toBeNull();
    expect(host.querySelector(".news-section .news-title")?.textContent).toBe("Site Status");
  });
});
