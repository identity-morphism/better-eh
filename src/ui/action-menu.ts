import { buttonEl, el, openPopup } from "./dom";
import type { PopoverBinding } from "./popover";
import { bindPopover, closePopovers } from "./popover";

/** One row of an {@link openActionMenu} panel. */
export type ActionMenuItem =
  | { label: string; run: () => void }
  | { label: string; href: string; native?: boolean }
  | { label: string; href: string; popup: { width: number; height: number } };

/** Inputs for {@link openActionMenu}. */
interface ActionMenuRequest {
  anchor: HTMLElement;
  label: string;
  items: readonly ActionMenuItem[];
  signal?: AbortSignal;
}

/**
 * Open a menu of secondary actions anchored to `anchor`.
 *
 * Pair it with {@link bindContextMenu} so the same menu opens on right-click, Shift+F10 or the menu
 * key.
 */
export function openActionMenu({
  anchor,
  label,
  items,
  signal,
}: ActionMenuRequest): PopoverBinding {
  closePopovers();

  const binding = bindPopover(
    anchor,
    (close) => {
      const content = el("div", { class: "action-menu", role: "none" });

      for (const item of items) {
        const node = !("href" in item)
          ? buttonEl({
              class: "action-menu-item",
              role: "menuitem",
              text: item.label,
              onclick: () => {
                close();
                item.run();
              },
            })
          : (() => {
              const href = item.href;
              const popup = "popup" in item ? item.popup : undefined;
              return el("a", {
                class: "action-menu-item",
                role: "menuitem",
                href,
                "data-native": "native" in item && item.native === true ? "" : null,
                text: item.label,
                onclick: (event: Event) => {
                  close();
                  if (popup) {
                    event.preventDefault();
                    openPopup(href, popup.width, popup.height);
                  }
                },
              });
            })();
        content.append(node);
      }

      return { content };
    },
    { role: "menu", label, className: "action-menu-panel", autoFocus: true },
    signal,
  );

  binding.open();
  return binding;
}

/** Open `open` on right-click instead of the browser menu. */
export function bindContextMenu(
  element: HTMLElement,
  open: () => void,
  signal?: AbortSignal,
): void {
  element.addEventListener(
    "contextmenu",
    (event) => {
      event.preventDefault();
      open();
    },
    signal === undefined ? undefined : { signal },
  );
}
