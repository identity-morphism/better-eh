/**
 * Stress pages for the visual preview: the shapes that break layouts and pass unit tests.
 *
 * Every value is generated. Ids are in an invented range, the token is all zeroes, names are filler
 * and every image resolves to a drawn placeholder.
 */

import { ROOT } from "./fixture-server";

/** A gallery with more than 80 tags, very long titles, a long comment and several thumb pages. */
export const STRESS_GALLERY = "/g/900001/0000000000/";

/** A listing where every title is very long. */
export const STRESS_LIST = "/tag/preview:long_titles";

const LONG_TITLE =
  "[Placeholder Circle With An Unreasonably Long Name (Sample Author, Another Sample Author)] " +
  "The Extremely Long Title That Keeps Going Well Past Any Reasonable Line Length To Show How " +
  "Headings Wrap, Clamp Or Overflow | A Second Romanised Title Of Similar Length For Good " +
  "Measure (Some Very Long Parody Name) [English] [Placeholder Translation Group] [Digital]";

const UNBROKEN = "Unbroken".repeat(24);

const TAG_GROUPS: ReadonlyArray<readonly [string, number]> = [
  ["language", 3],
  ["parody", 6],
  ["character", 14],
  ["group", 2],
  ["artist", 4],
  ["male", 18],
  ["female", 34],
  ["mixed", 5],
  ["other", 8],
];

function tagRows(): string {
  return TAG_GROUPS.map(([namespace, count]) => {
    const tags = Array.from({ length: count }, (_, index) => {
      const name =
        index % 7 === 3
          ? `a considerably longer sample ${namespace} tag ${index + 1}`
          : `sample ${index + 1}`;
      return `<a href="/tag/${namespace}:${name.replaceAll(" ", "+")}">${name}</a>`;
    });
    return `<tr><td class="tc">${namespace}:</td><td>${tags.join(" ")}</td></tr>`;
  }).join("\n");
}

function comment(author: string, body: string): string {
  return `<div class="c1"><div class="c2"><div class="c3">Posted on 02 January 2024, 03:04 by: &nbsp; <a href="/uploader/${author}">${author}</a></div></div><div class="c6">${body}</div></div>`;
}

const STRESS_THUMBS = 40;
const STRESS_PAGES = 1234;

export function stressGallery(): string {
  const thumbs = Array.from({ length: STRESS_THUMBS }, (_, index) => {
    const page = index + 1;
    return `<a href="/s/0000000000/900001-${page}"><div style="width: 200px; height: 282px; background-position: -${(index % 20) * 200}px 0px; background-image: url(&quot;/sprites/stress-${Math.floor(index / 20)}.jpg&quot;)" title="Page ${page}"></div></a>`;
  }).join("\n");
  return `<!doctype html>
<html lang="en">
  <body>
    <div id="gdc"><div class="cs ct3">Manga</div></div>
    <h1 id="gn">${LONG_TITLE}</h1>
    <h1 id="gj">${"とても長いサンプルタイトル".repeat(8)} ${UNBROKEN}</h1>
    <div id="gdn"><a href="/uploader/sample_uploader_with_a_very_long_account_name">sample_uploader_with_a_very_long_account_name</a></div>
    <table id="gdd"><tbody>
      <tr><td class="gdt1">Posted:</td><td class="gdt2">2024-01-02 03:04</td></tr>
      <tr><td class="gdt1">Visible:</td><td class="gdt2">Yes</td></tr>
      <tr><td class="gdt1">Language:</td><td class="gdt2">English &nbsp;TR</td></tr>
      <tr><td class="gdt1">File Size:</td><td class="gdt2">1.95 GiB</td></tr>
      <tr><td class="gdt1">Length:</td><td class="gdt2">${STRESS_PAGES} pages</td></tr>
    </tbody></table>
    <div id="taglist"><table><tbody>
${tagRows()}
    </tbody></table></div>
    <div id="rating_label">Average: 4.87</div>
    <div id="rating_count">123,456</div>
    <div id="favcount">98765 times</div>
    <div id="fav"><div style="background-position: 0px -40px">favorited</div></div>
    <a id="favoritelink" href="#">A favorite folder with a long name</a>
    <div id="gd1"><div style="width: 250px; height: 353px; background-image: url(&quot;https://img.example/stress-cover.jpg&quot;)"></div></div>
    <div id="gdt">
${thumbs}
    </div>
    <div class="gpc">Showing 1 - ${STRESS_THUMBS} of ${STRESS_PAGES}</div>
    <div id="cdiv">
      ${comment("alice", "A short comment.")}
      ${comment("bob", `${"A long paragraph of placeholder words to fill the comment column. ".repeat(20)}<br /><br />${UNBROKEN}`)}
    </div>
  </body>
</html>`;
}

export function stressList(): string {
  const rows = Array.from({ length: 25 }, (_, index) => {
    const gid = 900_001 + index;
    const href = `/g/${gid}/0000000000/`;
    const title = index % 5 === 4 ? `${UNBROKEN} ${index + 1}` : `${LONG_TITLE} ${index + 1}`;
    return `<tr>
      <td class="gl1c"><div class="cn ct${(index % 9) + 1}">Manga</div></td>
      <td class="gl2c">
        <div class="glthumb"><img src="https://img.example/stress-${index}.jpg" style="width: 250px; height: ${index % 3 === 0 ? 180 : 353}px" /></div>
        <div><div id="posted_${gid}">2024-01-02 03:04</div></div>
        <div><div class="ir" style="background-position: -${(index % 5) * 16}px -1px"></div></div>
      </td>
      <td class="gl3c glname"><a class="glink" href="${href}">${title}</a></td>
      <td class="gl4c glhide"><div><a href="/uploader/alice74">alice74</a></div><div>${STRESS_PAGES} pages</div></td>
    </tr>`;
  }).join("\n");
  return `<!doctype html>
<html lang="en">
  <body>
    <div class="searchtext"><p>Found 1,234,567 results.</p></div>
    <table class="itg"><tbody>
${rows}
    </tbody></table>
    <a id="dnext" href="${STRESS_LIST}?next=1">Next</a>
  </body>
</html>`;
}

/** A reader page for any address the fixtures do not cover, so every thumbnail opens something. */
export async function readerPage(
  hash: string,
  gid: string,
  page: number,
  total: number,
): Promise<string> {
  const link = (target: number, text: string): string =>
    `<a href="/s/${hash}/${gid}-${Math.min(total, Math.max(1, target))}">${text}</a>`;
  const fixture = await Bun.file(`${ROOT}/test/fixtures/viewer.html`).text();
  return fixture
    .replace("[Circle] A Viewer Title | Subtitle [English]", LONG_TITLE)
    .replace(
      "https://e-hentai.org/s/hash123/987654-2",
      `/s/${hash}/${gid}-${Math.min(total, page + 1)}`,
    )
    .replace("https://img.example/pages/2.jpg", `https://img.example/page-${page}.jpg`)
    .replace('<a href="/s/hash123/987654-1">Previous</a>', link(page - 1, "Previous"))
    .replace('<a href="/s/hash123/987654-3">Next</a>', link(page + 1, "Next"))
    .replace("/g/987654/abcdef1234/", `/g/${gid}/0000000000/`)
    .replace("2 / 3", `${page} / ${total}`);
}

export const STRESS_PAGE_COUNT = STRESS_PAGES;
