import type { Child } from "./dom";
import { el } from "./dom";
import { siteNav } from "./site-nav";

interface ListHeaderOptions {
  title: string;
  /** One summary line or several badges. */
  summary: readonly Child[];
}

/** The shared heading row above every listing view. */
export function listHeader({ title, summary }: ListHeaderOptions): HTMLElement {
  return el(
    "div",
    { class: "list-header" },
    el("div", { class: "list-heading" }, el("h1", { text: title })),
    el("div", { class: "list-summary" }, ...summary),
  );
}

interface PageScaffoldOptions {
  title: string;
  /** One summary line or several badges. */
  summary: readonly Child[];
  signal: AbortSignal;
}

/**
 * Clear the host and stack the chrome every listing page opens with: the slim site nav and the
 * shared heading. Returns the host so the caller can append its own body.
 */
export function pageScaffold(host: HTMLElement, options: PageScaffoldOptions): HTMLElement {
  host.replaceChildren(
    siteNav(options.signal),
    listHeader({ title: options.title, summary: options.summary }),
  );
  return host;
}

/** The link from a gallery sub-page back to its gallery; each page keeps its own class. */
export function galleryBackLink(href: string, className: string): HTMLElement {
  return el("a", { class: className, href, text: "Back to gallery" });
}
