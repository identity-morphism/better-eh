import { beforeEach, describe, expect, test } from "bun:test";

import { cellAfter } from "../../src/views/gallery";
import { installDom } from "./dom";

let doc: Document;
let grid: HTMLElement;

/** Append one cell carrying a page label, the way the gallery stamps its thumbnails. */
function cell(label: number): HTMLElement {
  const node = doc.createElement("div");
  node.className = "thumb-cell";
  node.dataset.page = String(label);
  grid.append(node);
  return node;
}

beforeEach(() => {
  doc = installDom();
  grid = doc.createElement("div");
  grid.className = "thumbs";
  doc.body.append(grid);
});

describe("cellAfter", () => {
  test("finds nothing after a page that continues the grid", () => {
    cell(1);
    cell(20);

    expect(cellAfter(grid, 21)).toBeNull();
  });

  test("names the block an out-of-order page belongs ahead of", () => {
    cell(1);
    cell(20);
    const distant = cell(51);

    expect(cellAfter(grid, 26)).toBe(distant);
  });

  test("takes the earliest later block, not the last", () => {
    cell(1);
    const middle = cell(26);
    cell(51);

    expect(cellAfter(grid, 2)).toBe(middle);
  });

  test("ignores children with no page of their own", () => {
    const spacer = doc.createElement("div");
    spacer.className = "gallery-anchor-spacer";
    grid.append(spacer);
    const later = cell(26);

    expect(cellAfter(grid, 1)).toBe(later);
  });
});
