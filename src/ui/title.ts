import type { ParsedTitle, TitleMetadata } from "../types";
import { el } from "./dom";

function metaNode(meta: TitleMetadata): HTMLElement {
  const node = el("span", { class: `meta-item meta-${meta.type}` });

  if (meta.type !== "artist") {
    node.textContent = meta.text;
    return node;
  }

  const match = /^(.*?)\(([^)]+)\)(.*)$/.exec(meta.text);
  if (!match) {
    node.textContent = meta.text;
    return node;
  }

  node.append(match[1] ?? "", el("span", { text: `(${match[2]})` }), match[3] ?? "");
  return node;
}

/** One piece of a parsed title, in display order. Both title renderers map over these. */
export type TitleSegment =
  | { kind: "leadingMeta"; meta: TitleMetadata }
  | { kind: "primary"; text: string }
  | { kind: "secondary"; text: string }
  | { kind: "trailingMeta"; meta: TitleMetadata };

/**
 * The primary title as displayed: the parser leaves an unnameable title's primary empty, so the
 * fallback lives at render, in this one place every title surface reads through.
 */
export function displayTitlePrimary(title: ParsedTitle): string {
  return title.primary.trim() === "" ? "Untitled" : title.primary;
}

/** The shared shape of a parsed title: leading metadata, primary, secondary, trailing metadata. */
export function titleSegments(title: ParsedTitle): TitleSegment[] {
  return [
    ...title.leading.map((meta): TitleSegment => ({ kind: "leadingMeta", meta })),
    { kind: "primary", text: displayTitlePrimary(title) },
    ...(title.secondary ? [{ kind: "secondary", text: title.secondary } as TitleSegment] : []),
    ...title.trailing.map((meta): TitleSegment => ({ kind: "trailingMeta", meta })),
  ];
}

/** Render a parsed gallery title with the viewer's metadata hierarchy. */
export function titleNodes(title: ParsedTitle): DocumentFragment {
  const fragment = document.createDocumentFragment();

  // Spans, not divs: the same fragment feeds the gallery heading and the reader's <h1>.
  const leading = el("span", { class: "title-meta-wrap" });
  const main = el("span", { class: "title-main" });
  const trailing = el("span", { class: "title-meta-wrap" });

  for (const segment of titleSegments(title)) {
    if (segment.kind === "leadingMeta") {
      leading.append(metaNode(segment.meta));
    } else if (segment.kind === "trailingMeta") {
      trailing.append(metaNode(segment.meta));
    } else if (segment.kind === "primary") {
      main.append(el("span", { class: "title-primary", text: segment.text }));
    } else {
      // Non-breaking spaces keep the pipe attached to both titles; a plain space let the
      // secondary title wrap onto a line that starts with "|".
      main.append(
        el("span", { class: "title-sep", text: "\u00A0|\u00A0" }),
        el("span", { class: "title-secondary", text: segment.text }),
      );
    }
  }

  fragment.append(leading, main, trailing);
  return fragment;
}
