import type { TorrentInfo } from "../data/gallery-torrents";
import { loadTorrentInfo } from "../data/gallery-torrents";
import type { GalleryTorrent, GalleryTorrentsPage } from "../parse/gallery-torrents";
import { buttonEl, el } from "../ui/dom";
import { factRow } from "../ui/fact-row";
import { galleryBackLink, pageScaffold } from "../ui/page-scaffold";
import { createPendingAction } from "../ui/pending-action";
import { nativeEmptyPanel } from "../ui/state-panel";
import { countText } from "../ui/text";
import type { ViewContext } from "./context";

/** Loader the Details button uses; tests inject a fake, production posts through the site form. */
export type LoadTorrentInfo = (
  pageUrl: string,
  gtid: string,
  signal: AbortSignal,
) => Promise<TorrentInfo>;

export interface GalleryTorrentsViewDeps {
  loadInfo?: LoadTorrentInfo;
}

function metaItem(label: string, value: string | null): HTMLElement {
  return factRow(label, value === null || value === "" ? "—" : value, "gallery-torrent-meta-item");
}

function infoRow(label: string, href: string | null): HTMLElement {
  return factRow(
    label,
    href === null
      ? el("span", { class: "gallery-torrent-info-unavailable", text: "Not available" })
      : el("a", {
          class: "gallery-torrent-info-link",
          href,
          rel: "nofollow",
          text: "Download torrent",
        }),
    "gallery-torrent-info-row",
  );
}

function infoNodes(info: TorrentInfo): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  nodes.push(
    el(
      "div",
      { class: "gallery-torrent-info" },
      infoRow("Personalized torrent", info.personalizedHref),
      infoRow("Redistributable torrent", info.redistributableHref),
    ),
  );
  if (info.comments !== "") {
    nodes.push(el("p", { class: "gallery-torrent-comments", text: info.comments }));
  }
  return nodes;
}

function loadingPanel(): HTMLElement {
  return el(
    "div",
    { class: "gallery-torrent-details", "aria-busy": "true" },
    el("p", { class: "gallery-torrent-loading", text: "Loading torrent details…" }),
  );
}

/**
 * Build one torrent row.
 *
 * The details POST only runs when the reader asks for it, and its result is kept for the life of
 * the card: opening it again toggles the panel instead of repeating the request.
 */
function torrentCard(
  page: GalleryTorrentsPage,
  torrent: GalleryTorrent,
  ctx: ViewContext,
  loadInfo: LoadTorrentInfo,
): HTMLElement {
  const name = torrent.name === "" ? "Torrent" : torrent.name;
  const title =
    torrent.downloadHref === null
      ? el("span", { class: "gallery-torrent-name", text: name })
      : el("a", {
          class: "gallery-torrent-name",
          href: torrent.downloadHref,
          rel: "nofollow",
          title: name,
          text: name,
        });

  const detailsId = `gallery-torrent-details-${torrent.gtid}`;
  const detailsSlot = el("div", {
    class: "gallery-torrent-details-slot",
    id: detailsId,
    hidden: "",
  });
  const button = buttonEl({
    class: "btn btn-small gallery-torrent-details-button",
    "aria-expanded": "false",
    "aria-controls": detailsId,
    text: "Details",
  });

  const pending = createPendingAction();
  let requested = false;
  let open = false;

  const show = (visible: boolean): void => {
    open = visible;
    detailsSlot.toggleAttribute("hidden", !visible);
    button.setAttribute("aria-expanded", String(visible));
    button.textContent = visible ? "Hide details" : "Details";
  };

  button.addEventListener(
    "click",
    () => {
      if (requested) {
        show(!open);
        return;
      }

      requested = true;
      show(true);
      const panel = loadingPanel();
      detailsSlot.replaceChildren(panel);
      void pending.run({
        run: () => loadInfo(page.url, torrent.gtid, ctx.signal),
        signal: ctx.signal,
        setBusy: (busy) => {
          button.disabled = busy;
        },
        // Disabling Details drops its focus; both outcomes put it back on the button.
        settle: () => button,
        recover: () => button,
        success: (info) => {
          panel.removeAttribute("aria-busy");
          panel.replaceChildren(...infoNodes(info));
        },
        failure: "Torrent details could not be loaded.",
        failed: (message) => {
          panel.removeAttribute("aria-busy");
          // Insert the alert empty, then fill it: assistive tech ignores a node that arrives
          // already carrying its text (see `announceInto`).
          const alert = el("p", { class: "gallery-torrent-error", role: "alert" });
          panel.replaceChildren(alert);
          alert.textContent = message;
        },
      });
    },
    { signal: ctx.signal },
  );

  return el(
    "article",
    { class: "gallery-torrent-card" },
    el("div", { class: "gallery-torrent-head" }, title, button),
    el(
      "div",
      { class: "gallery-torrent-meta" },
      metaItem("Posted", torrent.posted),
      metaItem("Size", torrent.size),
      metaItem("Seeds", torrent.seeds === null ? "—" : String(torrent.seeds)),
      metaItem("Peers", torrent.peers === null ? "—" : String(torrent.peers)),
      metaItem("Downloads", torrent.downloads === null ? "—" : String(torrent.downloads)),
      metaItem("Uploader", torrent.uploader ?? "—"),
    ),
    detailsSlot,
  );
}

/**
 * Render the gallery's torrent list.
 *
 * The site presents this as a small popup; the app renders it as a normal page so the tracker links
 * and each torrent's details are readable without a second window. On a phone the meta line wraps
 * under the name, and the details panel is a full-width block under its card.
 */
export function renderGalleryTorrents(
  host: HTMLElement,
  data: GalleryTorrentsPage,
  ctx: ViewContext,
  deps: GalleryTorrentsViewDeps = {},
): void {
  const loadInfo: LoadTorrentInfo = deps.loadInfo ?? loadTorrentInfo;
  pageScaffold(host, {
    title: ctx.heading ?? (data.title === "" ? "Gallery torrents" : data.title),
    summary: [el("span", { text: countText(data.torrents.length, "torrent") })],
    signal: ctx.signal,
  });
  const root = el("div", { id: "gallery-torrents", class: "gallery-torrents" });

  if (data.galleryHref !== null) {
    root.append(galleryBackLink(data.galleryHref, "gallery-torrents-back"));
  }

  if (data.torrents.length === 0) {
    root.append(nativeEmptyPanel("No torrents were found for this gallery."));
  } else {
    const list = el("div", { class: "gallery-torrent-list" });
    for (const torrent of data.torrents) {
      list.append(torrentCard(data, torrent, ctx, loadInfo));
    }
    root.append(list);
  }

  host.append(root);
}
