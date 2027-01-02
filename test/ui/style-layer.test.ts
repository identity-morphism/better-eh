import { describe, expect, test } from "bun:test";

/**
 * The reader sheet (`src/style.css`) compiles into the app bundle in the final `reader` layer, so
 * layer order (not a second unlayered injection) is what makes its rules outrank app components and
 * utilities. This pins that wiring: the layer declaration ends at `reader`, and the reader import
 * is the one import assigned to it, after every component sheet.
 */
const tailwindCss = await Bun.file(`${import.meta.dir}/../../src/tailwind.css`).text();
const listCss = await Bun.file(`${import.meta.dir}/../../src/list.css`).text();

describe("reader layer contract", () => {
  test("declares reader as the final layer", () => {
    expect(tailwindCss).toContain("@layer theme, base, components, utilities, reader;");
  });

  test("imports the reader sheet into the reader layer, after the component sheets", () => {
    const readerImport = tailwindCss.indexOf('@import "./style.css" layer(reader);');
    const lastComponent = tailwindCss.indexOf('@import "./news.css" layer(components);');
    expect(readerImport).toBeGreaterThan(-1);
    expect(lastComponent).toBeGreaterThan(-1);
    expect(readerImport).toBeGreaterThan(lastComponent);
  });

  test("imports the reader sheet exactly once", () => {
    expect(tailwindCss.split('@import "./style.css"').length - 1).toBe(1);
  });
});

describe("gallery thumb cells", () => {
  test("skip offscreen layout and paint inside the gallery grid only, sized from the sprite aspect", () => {
    expect(listCss).toContain(".thumb-grid .thumb-cell {");
    expect(listCss).toContain("content-visibility: auto;");
    expect(listCss).toContain(
      "calc(min(var(--thumb-size, 200px), var(--sprite-w, 200px)) * var(--thumb-ratio, 1.4) + 20px);",
    );
  });
});
