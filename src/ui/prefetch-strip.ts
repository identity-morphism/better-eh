import type { PrefetchState } from "../fetch/prefetch";
import { el } from "./dom";

/** One page in the reader's prefetch window. */
export interface PrefetchStripEntry {
  /** Signed distance from the page on screen; 0 is that page. */
  offset: number;
  /** Page number shown inside the cell. */
  label: string;
  /** Hover text with the page and its image state. */
  title: string;
  /** `empty` reserves the slot for a page that does not exist, keeping the row centred. */
  state: PrefetchState | "empty" | "queued";
}

export interface PrefetchStrip {
  /** Replace the strip with `entries`, reusing cells for offsets that stay put. */
  update(entries: readonly PrefetchStripEntry[]): void;
  /** Remove every cell and hide the strip. */
  stop(): void;
}

interface Cell {
  node: HTMLElement;
}

/**
 * Render the prefetch window as a column of small page markers beside the reader.
 *
 * This is a status readout, not a pager: the colour and pulse of each marker report whether its
 * image is still downloading, ready, or failed. Cells are keyed by offset so state changes update
 * in place instead of rebuilding the row.
 */
export function createPrefetchStrip(root: HTMLElement): PrefetchStrip {
  const cells = new Map<number, Cell>();

  const update = (entries: readonly PrefetchStripEntry[]): void => {
    const seen = new Set<number>();
    const ordered: HTMLElement[] = [];
    for (const entry of entries) {
      seen.add(entry.offset);
      let cell = cells.get(entry.offset);
      if (cell === undefined) {
        cell = { node: el("span", { class: "prefetch-slot" }) };
        cells.set(entry.offset, cell);
      }
      const { node } = cell;
      node.dataset.state = entry.state;
      node.dataset.offset = String(entry.offset);
      if (entry.state === "empty") {
        node.title = "";
        node.textContent = "";
        node.setAttribute("aria-hidden", "true");
        node.removeAttribute("role");
        node.removeAttribute("aria-label");
      } else {
        node.title = entry.title;
        node.textContent = entry.label;
        node.removeAttribute("aria-hidden");
        // State lives in colour/pulse visually; the list item name carries it in words.
        node.setAttribute("role", "listitem");
        node.setAttribute("aria-label", entry.title);
      }
      ordered.push(node);
    }
    for (const [offset, cell] of cells) {
      if (!seen.has(offset)) {
        cell.node.remove();
        cells.delete(offset);
      }
    }
    const current = [...root.children];
    if (
      current.length !== ordered.length ||
      current.some((node, index) => node !== ordered[index])
    ) {
      root.replaceChildren(...ordered);
    }
    root.hidden = entries.length <= 1;
  };

  return {
    update,
    stop() {
      root.replaceChildren();
      root.hidden = true;
      cells.clear();
    },
  };
}
