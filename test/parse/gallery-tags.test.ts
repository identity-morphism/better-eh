import { describe, expect, test } from "bun:test";

import { ParseMismatchError } from "../../src/parse/errors";
import { parseGalleryPage } from "../../src/parse/gallery";
import { assertGalleryPage } from "../../src/parse/sanity";
import { parseDocument } from "../parse-dom";

const GALLERY_URL = "https://e-hentai.org/g/123456/abcdef1234/";

const NOTE_PAGE = `
  <h1 id="gn">A Gallery</h1>
  <div id="taglist">
    <table>
      <tbody>
        <tr>
          <td class="tc">language:</td>
          <td>
            <a href="/tag/language:japanese">japanese | see the wiki | and the forum</a>
            <a href="/tag/language:english">english</a>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
`;

describe("parseGalleryPage tag notes", () => {
  test("splits the site's note off the tag name", () => {
    const [group] = parseGalleryPage(parseDocument(NOTE_PAGE), GALLERY_URL).tags;

    expect(group).toEqual({
      ns: { kind: "known", id: "language" },
      tags: [
        {
          name: "japanese",
          href: "https://e-hentai.org/tag/language:japanese",
          note: "see the wiki | and the forum",
        },
        { name: "english", href: "https://e-hentai.org/tag/language:english", note: null },
      ],
    });
  });
});

describe("parseGalleryPage tag namespaces", () => {
  test("keeps an unknown namespace label raw instead of inventing an id", () => {
    const html = `
      <h1 id="gn">A Gallery</h1>
      <div id="taglist"><table><tbody>
        <tr><td class="tc">misc:</td><td><a href="/tag/misc:other">other</a></td></tr>
        <tr><td class="tc">f:</td><td><a href="/tag/female:test">test</a></td></tr>
      </tbody></table></div>`;
    const [raw, alias] = parseGalleryPage(parseDocument(html), GALLERY_URL).tags;

    expect(raw?.ns).toEqual({ kind: "raw", raw: "misc" });
    expect(alias?.ns).toEqual({ kind: "known", id: "female" });
  });
});

describe("parseGalleryPage degenerate documents", () => {
  test("parses a page with neither a title nor a thumbnail as empty data", () => {
    const doc = parseDocument("<body></body>");

    // The parser only parses; the route sanity gate owns the layout rejection.
    const data = parseGalleryPage(doc, GALLERY_URL);
    expect(data.title.primary).toBe("");
    expect(data.thumbs).toEqual([]);
    expect(() => assertGalleryPage(data)).toThrow(ParseMismatchError);
  });

  test("keeps a page that still has thumbnails but lost its title", () => {
    const html = `
      <div id="gdt">
        <a href="/s/abc/123456-1">
          <div
            style="background-image:url(/sprites/a.jpg);width:200px;height:150px;background-position:0px 0px"
          ></div>
        </a>
      </div>
    `;
    const data = parseGalleryPage(parseDocument(html), GALLERY_URL);

    expect(data.title.primary).toBe("");
    expect(data.thumbs).toHaveLength(1);
  });
});
