import { appendChildren, buttonEl, el, icon } from "./dom";
import { ensureLiveHost } from "./live-region";

interface Message {
  text: string;
  count: number;
  node: HTMLElement | null;
  countNode: HTMLElement | null;
}

const messages: Message[] = [];
let host: HTMLElement | null = null;

function ensureHost(): HTMLElement {
  if (host?.isConnected) {
    return host;
  }
  const existing = document.getElementById("eh-banner-host");
  if (existing) {
    host = existing;
    // One persistent live region: banners are appended into it, never re-created around it.
    if (!existing.hasAttribute("aria-live")) {
      existing.setAttribute("role", "status");
      existing.setAttribute("aria-live", "polite");
      existing.setAttribute("aria-atomic", "false");
    }
    return existing;
  }
  host = ensureLiveHost("eh-banner-host", "eh-banner-host", {
    prepend: true,
    atomic: "false",
  });
  return host;
}

function build(message: Message): HTMLElement {
  const banner = el("div", { class: "eh-banner" });
  const countNode = el("span", { class: "eh-banner-count", text: `×${message.count}` });
  countNode.hidden = message.count <= 1;
  message.countNode = countNode;
  appendChildren(banner, [
    icon("warning"),
    el("span", { class: "eh-banner-text", text: message.text }),
    countNode,
    buttonEl(
      {
        class: "eh-banner-close",
        "aria-label": "Dismiss",
        onclick: () => {
          dismiss(message, banner);
        },
      },
      icon("close"),
    ),
  ]);
  return banner;
}

function dismiss(message: Message, banner: HTMLElement): void {
  const index = messages.indexOf(message);
  if (index >= 0) {
    messages.splice(index, 1);
  }

  // Move focus off the button before it leaves the document, or it falls to <body>.
  const hadFocus = banner.contains(document.activeElement);
  const next = messages[0]?.node;
  banner.remove();
  message.node = null;
  message.countNode = null;

  if (next) {
    next.querySelector<HTMLElement>(".eh-banner-close")?.focus();
    return;
  }
  if (host) {
    host.hidden = true;
  }
  // The last banner took its Dismiss button (and the user's focus) with it: land on the view
  // host instead of the document body, so the next Tab continues from the content.
  if (hadFocus) {
    document.getElementById("eh-view")?.focus();
  }
}

/**
 * Show a persistent site-wide warning. Identical messages are coalesced.
 *
 * Existing banners keep their DOM node: replacing the live region on every change re-announces
 * every banner and throws away the focus a keyboard user put on a Dismiss button.
 */
export function showBanner(text: string): void {
  const trimmed = text.trim();
  if (!trimmed) {
    return;
  }

  const container = ensureHost();
  container.hidden = false;

  const existing = messages.find((message) => message.text === trimmed);
  if (existing) {
    existing.count = Math.min(existing.count + 1, 99);
    if (existing.countNode) {
      existing.countNode.textContent = `×${existing.count}`;
      existing.countNode.hidden = existing.count <= 1;
    }
    return;
  }

  const message: Message = { text: trimmed, count: 1, node: null, countNode: null };
  const banner = build(message);
  message.node = banner;
  messages.push(message);
  container.append(banner);
}
