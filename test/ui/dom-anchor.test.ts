import { beforeEach, describe, expect, test } from "bun:test";

import { scrollAnchorOf } from "../../src/ui/dom";
import { installDom } from "./dom";

let doc: Document;
let container: HTMLElement;

/** A grid item with a fixed box, so the reading line can be aimed at it. */
function cell(id: string, top: number, height = 100): HTMLElement {
  const node = doc.createElement("div");
  node.dataset.scrollAnchor = id;
  node.getBoundingClientRect = () =>
    ({ top, bottom: top + height, left: 0, right: 100, width: 100, height }) as DOMRect;
  return node;
}

function stubHitTest(elements: HTMLElement[]): () => number {
  let calls = 0;
  Object.defineProperty(doc, "elementsFromPoint", {
    configurable: true,
    value: () => {
      calls += 1;
      return elements;
    },
  });
  return () => calls;
}

beforeEach(() => {
  doc = installDom();
  container = doc.createElement("div");
  container.getBoundingClientRect = () => ({ top: 0, left: 0, width: 100, height: 900 }) as DOMRect;
  doc.body.append(container);
});

describe("scrollAnchorOf", () => {
  test("falls back to document order without hit testing", () => {
    // The test DOM has no elementsFromPoint, which is the fallback path engines without it take.
    container.append(cell("1", -200), cell("2", 40), cell("3", 200));

    expect(scrollAnchorOf(container, 96)).toEqual({ id: "2", top: 40 });
  });

  test("answers from one hit test however long the grid is", () => {
    const target = cell("7", 40);
    container.append(cell("1", -200), target);
    const calls = stubHitTest([target]);

    expect(scrollAnchorOf(container, 96)).toEqual({ id: "7", top: 40 });
    expect(calls()).toBe(1);
  });

  test("skips a hit with no anchor above the item, such as sticky chrome", () => {
    const overlay = doc.createElement("header");
    const target = cell("4", 40);
    container.append(target, overlay);
    stubHitTest([overlay, target]);

    expect(scrollAnchorOf(container, 96)).toEqual({ id: "4", top: 40 });
  });

  test("returns nothing when the line crosses no item at all", () => {
    container.append(cell("1", -200, 50), cell("2", 180, 50));
    stubHitTest([]);

    // Order still answers: the next item below the line is the position to keep.
    expect(scrollAnchorOf(container, 96)).toEqual({ id: "2", top: 180 });

    const empty = doc.createElement("div");
    empty.getBoundingClientRect = () => ({ top: 0, left: 0, width: 100, height: 0 }) as DOMRect;
    doc.body.append(empty);
    expect(scrollAnchorOf(empty, 96)).toBeNull();
  });
});
