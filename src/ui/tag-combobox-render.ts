/**
 * Suggestion row rendering for the tag combobox: pure DOM building from one suggestion.
 *
 * The combobox closure owns state and events; this module owns how a suggestion looks and reads.
 */

import type { TagSign } from "../tags/model";
import type { Suggestion } from "../tags/suggest";
import { countText, el, nsClass } from "./dom";

/** Wrap the matched slice of `text` in `<mark>`; the rest stays plain text nodes. */
export function highlight(text: string, start: number, length: number): Array<Node | string> {
  if (start < 0 || length <= 0) {
    return [text];
  }
  const end = start + length;
  const nodes: Array<Node | string> = [
    text.slice(0, start),
    el("mark", { text: text.slice(start, end) }),
  ];
  if (end < text.length) {
    nodes.push(text.slice(end));
  }
  return nodes;
}

type CountRecord = ReadonlyMap<string, { readonly count: number; readonly lastUsed: number }>;

/**
 * A cheap revision for the ranking inputs. The maps are small (the storage limit is 200), and the
 * suggestion build that follows reads far more data than this hash.
 */
export function countsRevision(counts: CountRecord): number {
  let revision = counts.size;
  for (const [id, value] of counts) {
    revision = (Math.imul(revision, 31) + value.count + value.lastUsed) | 0;
    for (let index = 0; index < id.length; index += 1) {
      revision = (Math.imul(revision, 31) + id.charCodeAt(index)) | 0;
    }
  }
  return revision;
}

export interface SuggestionRowOptions {
  suggestion: Suggestion;
  slot: number;
  sign: TagSign;
  panelId: string;
  /** Whether this slot is the active option right now (for hover tracking). */
  isActive: (slot: number) => boolean;
  onHover: (slot: number) => void;
  onActivate: (slot: number) => void;
}

/** Build one suggestion row: badge, highlighted key, state meta, and its accessible name. */
export function buildSuggestionRow({
  suggestion,
  slot,
  sign,
  panelId,
  isActive,
  onHover,
  onActivate,
}: SuggestionRowOptions): HTMLElement {
  const id = `${panelId}-option-${slot}`;
  const node = el("div", {
    class: "tag-option",
    id,
    role: "option",
    "aria-selected": "false",
  });
  // The sign is only a visual glyph; the accessible name has to carry it too.
  const signLabel = sign === "-" ? "Exclude " : sign === "~" ? "Optional " : "";

  if (suggestion.kind === "namespace") {
    node.classList.add("is-namespace");
    node.append(
      el("span", { class: `tag-option-badge ${nsClass(suggestion.ns.id)}`, text: "ns" }),
      " ",
      el("span", { class: "tag-option-key", text: suggestion.ns.label }),
      " ",
      el("span", {
        class: "tag-option-meta",
        text: suggestion.tail === "" ? "namespace" : "complete namespace",
      }),
    );
    node.setAttribute(
      "aria-label",
      `${signLabel}ns ${suggestion.ns.label} ${
        suggestion.tail === "" ? "namespace" : `complete namespace with ${suggestion.tail}`
      }`,
    );
  } else {
    const { entry } = suggestion;
    if (sign !== "") {
      node.classList.add(sign === "-" ? "is-excluded" : "is-or");
      node.append(
        el("span", {
          class: "tag-option-sign",
          "aria-hidden": "true",
          text: sign === "-" ? "−" : "~",
        }),
      );
    }
    node.append(
      el("span", { class: `tag-option-badge ${nsClass(entry.ns.id)}`, text: entry.ns.label }),
      " ",
    );

    const key = el("span", { class: "tag-option-key" });
    key.append(
      ...highlight(entry.key, suggestion.match?.start ?? -1, suggestion.match?.length ?? 0),
    );
    node.append(key);

    if (suggestion.applied) {
      node.classList.add("is-applied");
      node.append(" ", el("span", { class: "tag-option-meta", text: "applied" }));
      node.setAttribute(
        "aria-label",
        `${entry.ns.label} ${entry.key} applied, already applied. Activate to remove.`,
      );
    } else if (suggestion.recent) {
      node.append(" ", el("span", { class: "tag-option-meta", text: "recent" }));
      node.setAttribute(
        "aria-label",
        `${signLabel}${entry.ns.label} ${entry.key} recent, recently used`,
      );
    } else if (entry.count > 0) {
      const label = countText(entry.count, "gallery", "galleries");
      node.append(" ", el("span", { class: "tag-option-meta", text: label }));
      node.setAttribute("aria-label", `${signLabel}${entry.ns.label} ${entry.key}, ${label}`);
    } else {
      node.setAttribute("aria-label", `${signLabel}${entry.ns.label} ${entry.key}`);
    }
  }

  node.addEventListener("pointerdown", (event) => {
    // Keep focus in the input; the click below performs the insertion.
    event.preventDefault();
  });
  node.addEventListener("pointermove", () => {
    if (!isActive(slot)) {
      onHover(slot);
    }
  });
  node.addEventListener("click", () => {
    onActivate(slot);
  });
  return node;
}
