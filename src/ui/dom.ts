export type Child = Node | string | number | null | undefined | false;

type EventHandler = (event: Event) => void;

interface Props {
  onclick?: ((event: MouseEvent) => void) | undefined;
  onpointerdown?: ((event: PointerEvent) => void) | undefined;
  onpointerenter?: ((event: PointerEvent) => void) | undefined;
  onpointermove?: ((event: PointerEvent) => void) | undefined;
  onfocusin?: ((event: FocusEvent) => void) | undefined;
  [key: string]:
    | string
    | number
    | boolean
    | null
    | undefined
    | EventHandler
    | ((event: MouseEvent) => void)
    | ((event: PointerEvent) => void)
    | ((event: FocusEvent) => void);
}

/**
 * Create an element with attributes, events, and children.
 *
 * Values for `class`, `text`, and `style` are treated specially. Keys starting with `on` are
 * registered as event listeners. Everything else becomes an attribute. The helper never interprets
 * strings as HTML.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) {
      continue;
    }
    if (key === "class") {
      node.className = String(value);
    } else if (key === "text") {
      node.textContent = String(value);
    } else if (key === "style") {
      node.style.cssText = String(value);
    } else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventHandler);
    } else {
      node.setAttribute(key, String(value));
    }
  }

  appendChildren(node, children);
  return node;
}

/**
 * A `<button>` that cannot submit a form by accident.
 *
 * A button inside a form defaults to `type=submit`, so this helper sets `type="button"` once for
 * every non-submitting control. `props` wins, so the site's own forms still pass `type: "submit"`.
 */
export function buttonEl(props: Props = {}, ...children: Child[]): HTMLButtonElement {
  return el("button", { type: "button", ...props }, ...children);
}

export function appendChildren(parent: ParentNode, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/**
 * A text input with the mobile and autofill hints every free-text field uses: no autocompletion, no
 * autocorrect, no spellchecking. `props` wins over the defaults.
 */
export function textInput(props: Props = {}): HTMLInputElement {
  return el("input", {
    type: "text",
    autocomplete: "off",
    autocapitalize: "none",
    autocorrect: "off",
    spellcheck: "false",
    ...props,
  });
}

/** A {@link textInput} that sets `type=search` and `enterkeyhint`; the surrounding form submits. */
export function searchInput(props: Props = {}): HTMLInputElement {
  return textInput({ type: "search", enterkeyhint: "search", ...props });
}

/**
 * The site's own tag composer (`new_tags`). The tag menu and the gallery tag pane both submit
 * through this field, so its name and hints must not drift.
 */
function tagInput(className: string): HTMLInputElement {
  return textInput({
    class: className,
    name: "new_tags",
    placeholder: "Add tags, comma separated",
    "aria-label": "New tags",
    maxlength: "200",
  });
}

/** Namespace badge class (`ns-<id>`), sanitised so an id can never break the class list. */
export function nsClass(ns: string): string {
  return `ns-${ns.replace(/[^a-z0-9_-]/giu, "")}`;
}

/** One tag composer form: the shared `new_tags` field, its submit button, and the submit wiring. */
export interface TagComposer {
  form: HTMLFormElement;
  input: HTMLInputElement;
  submit: HTMLButtonElement;
}

/**
 * Build an add-tags form that calls `onSubmit` with the trimmed field value on submit. Empty
 * submissions are ignored here, once, instead of at every composer.
 */
export function tagComposerForm(
  inputClass: string,
  formClass: string,
  signal: AbortSignal,
  onSubmit: (value: string, input: HTMLInputElement, submit: HTMLButtonElement) => void,
): TagComposer {
  const input = tagInput(inputClass);
  const submit = buttonEl({ class: "btn btn-small", type: "submit", text: "Add tags" });
  const form = el("form", { class: formClass }, input, submit);
  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      const value = input.value.trim();
      if (value !== "") {
        onSubmit(value, input, submit);
      }
    },
    { signal },
  );
  return { form, input, submit };
}

const ICON_PATHS = {
  back: "M15 18l-6-6 6-6",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2l-4.35-4.35",
  star: "M12 2.5l2.9 6.1 6.6.9-4.8 4.7 1.2 6.6-5.9-3.2-5.9 3.2 1.2-6.6L2.5 9.5l6.6-.9L12 2.5z",
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  warning: "M12 3L2 21h20L12 3zm0 6v6m0 3v.5",
  close: "M6 6l12 12M18 6L6 18",
  filter: "M3 5h18l-7 8v6l-4 2v-8L3 5z",
  arrowRight: "M5 12h14m-6-6 6 6-6 6",
  arrowLeft: "M19 12H5m6-6-6 6 6 6",
  arrowUp: "M12 19V5m-6 6 6-6 6 6",
  arrowDown: "M12 5v14m6-6-6 6-6-6",
  chevronLeft: "M15 6l-6 6 6 6",
  chevronRight: "M9 6l6 6-6 6",
  first: "M18 6l-6 6 6 6M11 6l-6 6 6 6",
  last: "M6 6l6 6-6 6M13 6l6 6-6 6",
  play: "M8 5l11 7-11 7V5z",
  thumbs: "M3 5h18v14H3zM9 5v14M15 5v14",
  layout: "M3 4h8v16H3zM13 4h8v16h-8z",
  pause: "M7 5h4v14H7zM13 5h4v14h-4z",
  download: "M12 3v11m0 0-4.5-4.5M12 14l4.5-4.5M5 19h14",
  history: "M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z",
  bookmark: "M6 3h12v18l-6-4.5L6 21V3z",
  help: "M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20Zm-.2-5.5h.01M9.6 9.2A2.6 2.6 0 1 1 12 12.4c-.6.3-.8.7-.8 1.6",
} as const;

type IconName = keyof typeof ICON_PATHS;

/** Build a 24x24 stroked icon. */
export function icon(name: IconName, filled = false): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");

  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICON_PATHS[name]);
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", filled ? "0" : "2");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("fill", filled ? "currentColor" : "none");
  svg.append(path);
  return svg;
}

/**
 * Run `fn` when `signal` aborts (immediately, if it already has), exactly once.
 *
 * Registering a bare abort listener misses the already-aborted case, which teardown code then has
 * to special-case at every site.
 */
export function whenAborted(signal: AbortSignal, fn: () => void): void {
  if (signal.aborted) {
    fn();
    return;
  }
  signal.addEventListener("abort", fn, { once: true });
}

/**
 * Run `fn` on the first user input (scroll gesture, tap, or key) on `target`, exactly once.
 *
 * Scroll takeovers (a history restore, an anchor landing) each need the same quartet of passive
 * listeners and the same "stop the moment the user reaches for the page" rule. Returns the disposer
 * that drops them when the takeover finishes on its own.
 */
export function watchUserInput(target: Window | HTMLElement, fn: () => void): () => void {
  const controller = new AbortController();
  const options: AddEventListenerOptions = {
    once: true,
    passive: true,
    signal: controller.signal,
  };
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"] as const) {
    target.addEventListener(type, fn, options);
  }
  return () => {
    controller.abort();
  };
}

/**
 * The sticky chrome's reading line in pixels: where anchored content must sit to clear the pinned
 * stack. The sticky measurer publishes it as a custom property; 96px is the stylesheet fallback.
 */
export function stickyReadingLine(): number {
  try {
    const parsed = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--sticky-reading-line"),
    );
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 96;
  } catch {
    return 96;
  }
}

/**
 * The semantic scroll anchor at a container's reading line, named with its viewport-top offset.
 * Captured when a position is saved; resolved against a later mount's layout on return.
 *
 * The item at the line is the browser's own answer: hit test the line and take the nearest anchored
 * ancestor, so the cost follows the number of hits rather than the number of items the container
 * holds. Engines without hit testing, and a line that falls between items, fall back to document
 * order.
 */
export function scrollAnchorOf(
  container: HTMLElement,
  line: number,
): { id: string; top: number } | null {
  return hitTestAnchor(container, line) ?? orderedAnchor(container, line);
}

/**
 * The anchored item under the reading line, or null when it is not the browser's answer.
 *
 * A grid can centre its tracks, so the left inset may fall in an empty margin: the middle and the
 * right inset are tried in turn before the caller falls back to document order.
 */
function hitTestAnchor(container: HTMLElement, line: number): { id: string; top: number } | null {
  if (typeof document.elementsFromPoint !== "function") {
    return null;
  }
  const box = container.getBoundingClientRect();
  const width = Math.max(box.width, 1);
  const inset = Math.min(24, width / 2);
  for (const x of [box.left + inset, box.left + width / 2, box.left + width - inset]) {
    const anchored = anchorAt(container, x, line);
    if (anchored !== null) {
      return anchored;
    }
  }
  return null;
}

/** The nearest anchored element containing the point, as an anchor. */
function anchorAt(
  container: HTMLElement,
  x: number,
  line: number,
): { id: string; top: number } | null {
  for (const element of document.elementsFromPoint(x, line)) {
    if (!(element instanceof HTMLElement) || !container.contains(element)) {
      continue;
    }
    // Hit order runs topmost first, so a sticky bar or an overlay simply carries no anchor and
    // the next hit answers instead.
    const anchored = element.closest<HTMLElement>("[data-scroll-anchor]");
    if (anchored === null || !container.contains(anchored)) {
      continue;
    }
    const id = anchored.dataset.scrollAnchor;
    if (id === undefined || id === "") {
      continue;
    }
    return { id, top: anchored.getBoundingClientRect().top };
  }
  return null;
}

/**
 * The first anchored item in document order whose box still crosses the line.
 *
 * Every anchored descendant counts, not only a direct child: a card grid keeps its cards inside one
 * column element per track.
 */
function orderedAnchor(container: HTMLElement, line: number): { id: string; top: number } | null {
  for (const item of container.querySelectorAll<HTMLElement>("[data-scroll-anchor]")) {
    const id = item.dataset.scrollAnchor;
    if (id === undefined || id === "") {
      continue;
    }
    const rect = item.getBoundingClientRect();
    if (rect.bottom > line) {
      return { id, top: rect.top };
    }
  }
  return null;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/** The noun form that matches `count`. */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return count === 1 ? singular : pluralForm;
}

/** `count` followed by its matching noun, e.g. `3 votes` or `1 gallery`. */
export function countText(count: number, singular: string, pluralForm?: string): string {
  return `${count.toLocaleString("en-US")} ${plural(count, singular, pluralForm)}`;
}

/**
 * Open a site page in the small window the native popups use.
 *
 * The gallery's archive, torrent and rename dialogs are sized windows on the site, not full pages;
 * opening them in a tab loses the gallery the user was reading. A blocked popup falls back to a
 * normal navigation so the action still works.
 */
export function openPopup(url: string, width: number, height: number): void {
  const features = `popup=yes,width=${width},height=${height},resizable=yes,scrollbars=yes`;
  const opened = window.open(url, "_blank", features);
  if (opened === null) {
    location.href = url;
  }
}

/**
 * Copy text to the clipboard: async Clipboard API first, then the selection fallback for managers
 * and contexts without it. Resolves whether the copy landed.
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && "clipboard" in navigator) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the selection path.
    }
  }
  if (typeof document.execCommand !== "function") {
    return false;
  }
  const area = el("textarea", { class: "sr-only", readonly: "" });
  area.value = text;
  document.body.append(area);
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

/** Save text as a downloaded file through a temporary object URL. */
export function downloadTextFile(
  filename: string,
  contents: string,
  mime = "application/json",
): void {
  const url = URL.createObjectURL(new Blob([contents], { type: mime }));
  const anchor = el("a", { href: url, download: filename });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Revoking in the same task can cancel the download in some browsers; defer it a tick.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

/**
 * One label/value pair, e.g. an archive's size or a torrent's seed count.
 *
 * The base classes live in `app.css`; a feature sheet adds only the layout that makes its rows
 * different. The value is wrapped so a link or a fallback notice keeps the same column.
 */
export function factRow(label: string, value: Child, className?: string): HTMLElement {
  return el(
    "div",
    { class: className === undefined ? "fact-row" : `fact-row ${className}` },
    el("span", { class: "fact-label", text: label }),
    el("span", { class: "fact-value" }, value),
  );
}
