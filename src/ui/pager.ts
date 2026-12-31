import { zeroBasedPageUrl } from "../parse/url";
import { parsePageInput } from "../strings";
import { buttonEl, el, icon, textInput } from "./dom";

/** Numeric page strip data; omitted for single-page or unknown-length listings. */
interface PagerPages {
  current: number;
  total: number;
  href: (page: number) => string;
}

/**
 * Numeric go-to-page control: one-based page numbers, no total required (the site rejects
 * overflow).
 */
interface PagerGoToPage {
  current: number;
  go: (page: number) => void;
}

/** Date/offset seek for cursor-paginated listings, which have no page numbers. */
interface PagerSeek {
  go: (value: string) => void;
}

/** Links and context text for one pagination bar. */
interface PagerOptions {
  /** First-page link, rendered beside `prev`; omit (or null) on, or at, the first page. */
  first?: string | null;
  last?: string | null;
  prev: string | null;
  next: string | null;
  /** Context text, e.g. "Showing 1 - 20 of 76 images"; omit when the view header already says it. */
  info?: string;
  label: string;
  /** Renders a numbered strip instead of bare previous/next links. */
  pages?: PagerPages;
  /** Jump directly to a page; shown only when the listing has another page. */
  goToPage?: PagerGoToPage;
  /** Seek to a date or offset; shown only when the listing has another page. */
  seek?: PagerSeek;
}

/**
 * One-based page number to the site's zero-based `?<param>=` URL.
 *
 * Both the toplist and the torrent index expose their page cursor this way: the first page has no
 * parameter, and every later page stores its zero-based index. `param` is the site's spelling, `p`
 * or `page`.
 */
function pageHref(baseUrl: string, page: number, param: string): string {
  return zeroBasedPageUrl(baseUrl, Math.max(0, page - 1), param);
}

/** Page numbers to show: the ends, the current page and one neighbour either side. */
function pageWindow(current: number, total: number): ReadonlyArray<number | null> {
  const wanted = new Set<number>([1, total, current - 1, current, current + 1]);
  const pages = [...wanted].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
  const out: Array<number | null> = [];
  let previous = 0;
  for (const page of pages) {
    if (previous !== 0 && page - previous > 1) {
      out.push(null);
    }
    out.push(page);
    previous = page;
  }
  return out;
}

function numericStrip({ current, total, href }: PagerPages): HTMLElement[] {
  return pageWindow(current, total).map((page) =>
    page === null
      ? el("span", { class: "pager-gap", "aria-hidden": "true", text: "…" })
      : page === current
        ? el(
            "span",
            { class: "pager-num is-current", "aria-current": "page", text: String(page) },
            el("span", { class: "sr-only", text: " (current page)" }),
          )
        : el("a", { class: "pager-num", href: href(page), text: String(page) }),
  );
}

/** Shared shell for the jump and seek controls: label, input, Go and a submit handler. */
function goToPageForm(
  label: string,
  input: HTMLInputElement,
  onSubmit: () => void,
): HTMLFormElement {
  const form = el(
    "form",
    { class: "pager-jump" },
    el("label", { class: "pager-jump-label", text: label }),
    input,
    buttonEl({ class: "btn btn-small", type: "submit", text: "Go" }),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    onSubmit();
  });
  return form;
}

/**
 * Build the `nav.pager` shared by every listing view.
 *
 * `first`/`prev`/`next`/`last` become links when present; a missing direction renders nothing. With
 * `pages` the bar adds a clickable numbered strip beside them, windowed around the current page and
 * always holding the first and last, so a reader can jump straight to a page instead of stepping
 * through the directions. The gallery, favorites, torrent list and search results all paginate
 * through one component and one set of styles. The bar hides itself when it has no link, no numbers
 * and no info, so single-page views do not pay for dead buttons.
 */
export function pager({
  first = null,
  last = null,
  prev,
  next,
  info = "",
  label,
  pages,
  goToPage,
  seek,
}: PagerOptions): HTMLElement {
  const wrap = el("nav", { class: "pager", "aria-label": label });
  const numbered = pages !== undefined && pages.total > 1;

  if (first) {
    wrap.append(
      el(
        "a",
        { class: "pager-btn pager-first", href: first },
        icon("first"),
        el("span", { text: "First" }),
      ),
    );
  }

  if (prev) {
    wrap.append(
      el(
        "a",
        { class: "pager-btn", href: prev },
        icon("arrowLeft"),
        el("span", { text: "Previous" }),
      ),
    );
  }

  if (info !== "") {
    // Live so appended pages announce the grown range instead of only repainting it.
    wrap.append(el("span", { class: "pager-info", "aria-live": "polite", text: info }));
  }

  if (numbered) {
    wrap.append(el("span", { class: "pager-nums" }, ...numericStrip(pages)));
  }

  if (next) {
    wrap.append(
      el("a", { class: "pager-btn", href: next }, el("span", { text: "Next" }), icon("arrowRight")),
    );
  }

  if (last) {
    wrap.append(
      el(
        "a",
        { class: "pager-btn pager-last", href: last },
        el("span", { text: "Last" }),
        icon("last"),
      ),
    );
  }

  const paginated = numbered || first !== null || last !== null || prev !== null || next !== null;
  if (goToPage && paginated) {
    const input = textInput({
      class: "field-input pager-jump-input",
      type: "number",
      min: 1,
      step: 1,
      inputmode: "numeric",
      value: String(goToPage.current),
      "aria-label": "Jump to page",
      title: "Jump to page",
    });
    wrap.append(
      goToPageForm("Page", input, () => {
        const page = parsePageInput(input.value);
        if (page !== null && page >= 1) {
          goToPage.go(page);
        }
      }),
    );
  }

  if (seek && paginated) {
    const input = textInput({
      class: "field-input pager-jump-input pager-seek-input",
      placeholder: "date or offset",
      "aria-label": "Seek to a date or offset",
      title: "Enter a year (2020), a date (2020-06-15), or an offset such as 1d, 2w, 3m or 1y.",
    });
    const form = goToPageForm("Seek", input, () => {
      const value = input.value.trim();
      if (value !== "") {
        seek.go(value);
      }
    });
    form.classList.add("pager-seek");
    wrap.append(form);
  }

  wrap.hidden =
    first === null && last === null && prev === null && next === null && !numbered && info === "";
  return wrap;
}

interface NumberedPagerOptions {
  baseUrl: string;
  /** One-based page the site is showing. */
  page: number;
  total: number;
  /** Site query parameter for the zero-based cursor (`p`, `page`). */
  param: string;
  label: string;
  navigate: (href: string) => void;
  prev?: string | null;
  next?: string | null;
  info?: string;
}

/** The numbered strip plus its jump control, shared by the site's numbered listings. */
export function numberedPager({
  baseUrl,
  page,
  total,
  param,
  label,
  navigate,
  prev = null,
  next = null,
  info = "",
}: NumberedPagerOptions): HTMLElement {
  const href = (target: number): string => pageHref(baseUrl, target, param);
  return pager({
    prev,
    next,
    info,
    label,
    pages: { current: page, total, href },
    goToPage: { current: page, go: (target) => navigate(href(target)) },
  });
}
