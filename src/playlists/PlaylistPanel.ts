import { open, save } from "@tauri-apps/plugin-dialog";
import {
  listPlaylists,
  createPlaylist,
  deletePlaylist,
  getPlaylistTracks,
  addTrackToPlaylist,
  removeTrackFromPlaylist,
  renameTrack,
  updateTrackSource,
  importM3u,
  exportM3u,
  type Playlist,
  type PlaylistTrack,
  type TrackInput,
} from "../lib/tauri-ipc";
import { track, trackError } from "../lib/analytics";
import { escapeHtml, formatDuration } from "../lib/ui-utils";
import { retroPanel, setTone, errorText, mountPanel, showLoadError, mobileStack } from "../webamp/retro-ui";
import { retroIcon } from "../webamp/retro";
import { openFiles } from "../webamp/file-actions";
import { askFields, askText, askYes } from "../webamp/ask";
import type Webamp from "webamp";
import { t } from "../i18n";
import { isMobile } from "../lib/platform";
import { asSaved, entryUrl, queueOf, restoreParts } from "./session";
import { playFrom } from "../player/play-next";
import { trackNames } from "../player/track-names";
import { importByLink, importProgress } from "../youtube/import-link";
import { exportToMusic } from "../youtube/youtube-service";
import { findAll, MISSING } from "../youtube/external-import";
import { closesOnEscape, isFrontWindow } from "../lib/ui-utils";
import { listKeys } from "../lib/list-keys";
import { NETWORK } from "../p2p/network";
import { takeOffers } from "../p2p/playlist-offers";
import { openNetworkSearch } from "../p2p/NetworkPanel";
import { invoke } from "@tauri-apps/api/core";
const tr = t;

/** On the phone, a downloaded file in GOAMP's storage can be copied to Music. */
function canExport(track: PlaylistTrack): boolean {
  return isMobile() && track.source === "local" && track.source_id.startsWith("/");
}

let panel: HTMLElement | null = null;
let webampRef: Webamp | null = null;
let currentPlaylistId: string | null = null;

export function initPlaylistPanel(webamp: Webamp) {
  webampRef = webamp;
}

export function togglePlaylistPanel() {
  if (panel) {
    closePanel();
  } else {
    openPanel();
  }
}

function sourceLabel(source: string): string {
  switch (source) {
    case "youtube":
      return "YT";
    case "soundcloud":
      return "SC";
    case "bandcamp":
      return "BC";
    case "audius":
      return "AU";
    case "radio":
      return "URL";
    case MISSING:
      return "?";
    case NETWORK:
      return "P2P";
    default:
      return t("File");
  }
}

function setStatus(text: string, tone: "ok" | "error" | "muted" | "info" = "muted") {
  setTone(document.getElementById("pl-status"), text, tone);
}

async function openPanel() {
  if (panel) return;

  const win = retroPanel({
    id: "playlist-panel-overlay",
    title: isMobile() ? t("My music") : t("Playlists"),
    // Fits beside the player on a 1280 px wide screen.
    width: 500,
    onClose: closePanel,
    closeId: "pl-close-btn",
    closeLabel: t("Close Playlists"),
    bodyClass: "gr-body--flush",
  });
  panel = win.panel;
  closesOnEscape(panel);
  win.body.innerHTML = `
    <div id="pl-tools" class="gr-row-inline" style="padding:8px">
      ${isMobile() ? `<button id="pl-files-btn" class="gr-btn"><span class="gr-icon">${retroIcon("folder")}</span>${t("Open Files")}</button>` : ""}
      <button id="pl-new-btn" class="gr-btn gr-btn--sm"><span class="gr-icon">${retroIcon("plus")}</span>${t("New playlist")}</button>
      ${isMobile() ? "" : `<button id="pl-import-btn" class="gr-btn gr-btn--sm" title="${t("Open a playlist file from Winamp, foobar2000 or VLC")}"><span class="gr-icon">${retroIcon("folder")}</span>${t("Import M3U")}</button>`}
      <button id="pl-link-btn" class="gr-btn gr-btn--sm" title="${t("YouTube, Spotify, Yandex Music or VK playlist link")}">${t("Import by link")}</button>
    </div>
    <div class="gr-row-inline pl-columns" style="align-items:stretch;padding:0 8px 8px;gap:8px;height:320px;max-height:60vh">
      <div id="pl-list" class="gr-list" style="width:168px;flex:none"></div>
      <div id="pl-tracks" class="gr-list gr-grow"></div>
    </div>
    <div id="pl-status" class="gr-status">${t("Select a playlist")}</div>
  `;

  mountPanel(panel);
  panel.style.display = "flex";

  document.getElementById("pl-new-btn")!.addEventListener("click", () => promptNewPlaylist());
  document.getElementById("pl-import-btn")?.addEventListener("click", () => importFile());
  document.getElementById("pl-link-btn")!.addEventListener("click", () => importLink());
  document.getElementById("pl-files-btn")?.addEventListener("click", () => { if (webampRef) void openFiles(webampRef); });
  document.addEventListener("keydown", panelKeyHandler);

  const playlists = await renderPlaylists();

  // The last one shown, or the first: an empty half of the window says nothing.
  const lastId = localStorage.getItem("goamp_last_playlist_id");
  const show = playlists.find((p) => p.id === lastId) ?? playlists[0];
  if (show && panel && !currentPlaylistId && !isMobile()) await selectPlaylist(show.id);
  // An import goes on while the window is closed.
  const running = importProgress();
  if (running) setStatus(running, "info");
}

function panelKeyHandler(e: KeyboardEvent) {
  if (e.key !== "Escape" || !panel || !isFrontWindow(panel)) return;
  e.stopImmediatePropagation();
  closePanel();
}

function closePanel() {
  if (panel) {
    document.removeEventListener("keydown", panelKeyHandler);
    mobileStack.remove(INSIDE);
    // The wrapper that holds the skin frame goes too.
    panel.style.display = "none";
    (panel.closest("[data-goamp-skin]") ?? panel).remove();
    panel = null;
    currentPlaylistId = null;
  }
}

const INSIDE = "pl-inside";

/** A phone shows the playlists or one of them, and back leads out of it. */
function showInside(on: boolean) {
  if (!isMobile() || !panel) return;
  panel.classList.toggle("is-inside", on);
  panel.querySelector(".pl-columns")?.classList.toggle("is-open", on);
  panel.querySelector(".goamp-skin-body")?.scrollTo?.(0, 0);
  if (on) mobileStack.push({ id: INSIDE, close: () => showInside(false) });
  else {
    mobileStack.remove(INSIDE);
    currentPlaylistId = null;
    setStatus(t("Select a playlist"));
    void renderPlaylists();
  }
}

/** Shows a playlist as the selected one. */
async function selectPlaylist(id: string) {
  currentPlaylistId = id;
  localStorage.setItem("goamp_last_playlist_id", id);
  showInside(true);
  await renderPlaylists();
  await renderTracks(id);
}

async function importFile() {
  const btn = document.getElementById("pl-import-btn") as HTMLButtonElement | null;
  // A second click would make a second playlist.
  if (btn) btn.disabled = true;
  try {
    const path = await open({ multiple: false, title: t("Import M3U"), filters: [{ name: "M3U", extensions: ["m3u", "m3u8"] }] });
    if (typeof path !== "string") return;
    setStatus(t("Reading the playlist"), "info");
    const r = await importM3u(path);
    track("playlist_imported", { count: r.added });
    if (r.added > 0) {
      // A new playlist is always last.
      const added = (await listPlaylists()).slice(-1)[0];
      if (added && panel) await selectPlaylist(added.id);
    }
    const missing = r.missing.length
      ? ". " + t("Not found: {n} ({names})", { n: r.missing.length, names: r.missing.slice(0, 3).join(", ") + (r.missing.length > 3 ? "…" : "") })
      : "";
    if (r.added > 0) setStatus(t("Imported {n} tracks into {name}", { n: r.added, name: r.name }) + missing, "ok");
    else setStatus((r.missing.length ? t("None of the files in this playlist were found") : t("This playlist has no tracks")) + missing, "error");
  } catch (e) {
    trackError(e, { action: "import_m3u" });
    setStatus(t("Could not import the playlist: {v}", { v: errorText(e) }), "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function importLink() {
  const btn = document.getElementById("pl-link-btn") as HTMLButtonElement | null;
  const url = await askText(t("YouTube, Spotify, Yandex Music or VK playlist link"), "", t("Import"));
  if (!url || btn?.disabled) return;
  if (btn) btn.disabled = true;
  try {
    const r = await importByLink(url.trim(), (text) => setStatus(text, "info"), () => !!panel);
    if (r.playlistId && panel) await selectPlaylist(r.playlistId);
    setStatus(r.message, r.playlistId ? "ok" : "error");
  } catch (e) {
    trackError(e, { action: "import_link" });
    setStatus(t("Could not import the playlist: {v}", { v: errorText(e) }), "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/** Opens the window with this playlist selected. */
export async function showPlaylist(id: string) {
  if (!panel) await openPanel();
  await selectPlaylist(id);
}

async function exportFile(playlistId: string) {
  try {
    const name = (await listPlaylists()).find((p) => p.id === playlistId)?.name ?? "playlist";
    const path = await save({
      title: t("Export M3U"),
      // Characters Windows does not allow in a file name.
      defaultPath: `${name.replace(/[\\/:*?"<>|]/g, "_")}.m3u8`,
      filters: [{ name: "M3U", extensions: ["m3u8", "m3u"] }],
    });
    if (!path) return;
    const r = await exportM3u(playlistId, path);
    if (r.written === 0) {
      setStatus(t("No track in this playlist can be opened by another player"), "error");
      return;
    }
    track("playlist_exported", { count: r.written });
    setStatus(
      t("Tracks saved to the file: {n}", { n: r.written }) + (r.skipped ? ". " + t("Left out: {n}", { n: r.skipped }) : ""),
      "ok",
    );
  } catch (e) {
    trackError(e, { action: "export_m3u" });
    setStatus(t("Could not export the playlist: {v}", { v: errorText(e) }), "error");
  }
}

async function promptNewPlaylist() {
  const name = await askText(t("Playlist name"));
  if (!name) return;

  try {
    const made = await createPlaylist(name);
    track("playlist_created");
    await selectPlaylist(made.id);
  } catch (e) {
    trackError(e, { action: "create_playlist" });
    setStatus(t("Could not create the playlist: {v}", { v: errorText(e) }), "error");
  }
}

async function renderPlaylists(): Promise<Playlist[]> {
  const container = document.getElementById("pl-list");
  if (!container) return [];

  try {
    const playlists = await listPlaylists();
    const hadFocus = container.contains(document.activeElement);
    container.innerHTML = "";

    if (playlists.length === 0) {
      container.innerHTML = `<div class="gr-empty">${t("No playlists yet")}</div>`;
      return playlists;
    }

    for (const pl of playlists) {
      const row = document.createElement("div");
      row.className = `gr-row${currentPlaylistId === pl.id ? " is-active" : ""}`;
      row.innerHTML = `
        <span class="gr-row-title">${escapeHtml(pl.name)}</span>
        <span class="gr-row-meta">${pl.track_count}</span>
        <button class="gr-btn gr-btn--icon pl-row-del" title="${t("Delete playlist")}" aria-label="${t("Delete playlist")}"><span class="gr-icon">${retroIcon("close")}</span></button>
      `;

      row.addEventListener("click", (e) => {
        if ((e.target as HTMLElement).closest(".pl-row-del")) return;
        void selectPlaylist(pl.id);
      });

      row.addEventListener("dblclick", async (e) => {
        if ((e.target as HTMLElement).closest(".pl-row-del")) return;
        const tracks = await getPlaylistTracks(pl.id);
        if (tracks.length > 0) {
          playPlaylist(tracks);
        }
      });

      row.querySelector(".pl-row-del")!.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!(await askYes(t("Delete the playlist {name}?", { name: pl.name }), t("Delete")))) return;
        try {
          await deletePlaylist(pl.id);
          if (currentPlaylistId === pl.id) {
            currentPlaylistId = null;
            const tracks = document.getElementById("pl-tracks");
            if (tracks) tracks.innerHTML = "";
          }
          track("playlist_deleted");
          await renderPlaylists();
        } catch (err) {
          trackError(err, { action: "delete_playlist" });
          setStatus(t("Could not delete the playlist: {v}", { v: errorText(err) }), "error");
        }
      });

      container.appendChild(row);
    }
    listKeys(container, ".gr-row");
    if (hadFocus) container.querySelector<HTMLElement>(".gr-row.is-active")?.focus();
    return playlists;
  } catch (e) {
    showLoadError(container, { what: t("Could not load playlists"), error: e, context: "playlists.load", retry: () => void renderPlaylists() });
    return [];
  }
}

/** What the player has, as playlist tracks, and the place of the current one. */
function playerQueue(): { tracks: TrackInput[]; index: number } {
  const state = (webampRef as any)?.store?.getState();
  // Autoplay's picks are in the queue as well, so they count here.
  const { tracks, index } = queueOf(state, new Set());
  return { tracks: tracks.map(asSaved), index };
}

/** A playlist that fits the window needs no search. */
const FILTER_FROM = 10;

/** A field that leaves only the rows with every typed word. */
function trackFilter(container: HTMLElement): HTMLElement {
  const input = document.createElement("input");
  input.id = "pl-filter";
  input.className = "gr-input";
  input.type = "text";
  input.autocomplete = "off";
  input.placeholder = t("Find in this playlist");
  input.setAttribute("aria-label", t("Find in this playlist"));
  input.style.cssText = "margin:4px;flex:none";
  input.addEventListener("input", () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    for (const row of container.querySelectorAll<HTMLElement>(".pl-track-row")) {
      const text = (row.dataset.find ?? "");
      row.style.display = words.every((w) => text.includes(w)) ? "" : "none";
    }
    listKeys(container, ".pl-track-row");
  });
  return input;
}

async function renderTracks(playlistId: string) {
  const container = document.getElementById("pl-tracks");
  if (!container) return;

  try {
    const tracks = await getPlaylistTracks(playlistId);
    container.innerHTML = "";

    // Action bar: play the playlist, or fill it from the current Webamp queue.
    const actionBar = document.createElement("div");
    actionBar.className = "gr-row-inline";
    actionBar.style.cssText = "padding:4px;flex-wrap:wrap;gap:4px;border-bottom:1px solid var(--gr-lo)";

    if (isMobile()) {
      const back = document.createElement("button");
      back.className = "gr-btn pl-back";
      back.textContent = t("Back");
      back.addEventListener("click", () => showInside(false));
      actionBar.appendChild(back);
    }

    if (tracks.length > 0) {
      const playAllBtn = document.createElement("button");
      playAllBtn.className = "gr-btn gr-btn--sm gr-btn--primary pl-play-all";
      playAllBtn.innerHTML = `<span class="gr-icon">${retroIcon("play")}</span>${t("Play all")}`;
      playAllBtn.addEventListener("click", () => playPlaylist(tracks));
      actionBar.appendChild(playAllBtn);
    }

    const addCurrentBtn = document.createElement("button");
    addCurrentBtn.className = "gr-btn gr-btn--sm pl-action-btn";
    addCurrentBtn.innerHTML = `<span class="gr-icon">${retroIcon("plus")}</span>${t("Playing track")}`;
    addCurrentBtn.title = t("Add the playing track");
    addCurrentBtn.addEventListener("click", async () => {
      const { tracks: queue, index } = playerQueue();
      const currentTrack = queue[index];
      if (!currentTrack) {
        setStatus(t("Nothing is playing"));
        return;
      }
      try {
        await addTrackToPlaylist(playlistId, currentTrack);
        await renderTracks(playlistId);
        await renderPlaylists();
        setStatus(t("Added {title}", { title: currentTrack.title }), "ok");
      } catch (e) {
        trackError(e, { action: "add_current_track" });
        setStatus(t("Could not add the track: {v}", { v: errorText(e) }), "error");
      }
    });
    actionBar.appendChild(addCurrentBtn);

    const addAllBtn = document.createElement("button");
    addAllBtn.className = "gr-btn gr-btn--sm pl-action-btn";
    addAllBtn.innerHTML = `<span class="gr-icon">${retroIcon("plus")}</span>${t("Whole queue")}`;
    addAllBtn.title = t("Add every track in the queue");
    addAllBtn.addEventListener("click", async () => {
      const wTracks = playerQueue().tracks;
      if (wTracks.length === 0) {
        setStatus(t("The queue is empty"));
        return;
      }
      try {
        for (const t of wTracks) {
          await addTrackToPlaylist(playlistId, t);
        }
        await renderTracks(playlistId);
        await renderPlaylists();
        setStatus(t("Added {n} tracks", { n: wTracks.length }), "ok");
        track("playlist_add_all", { count: wTracks.length });
      } catch (e) {
        trackError(e, { action: "add_all_tracks" });
        setStatus(t("Could not add the queue: {v}", { v: errorText(e) }), "error");
      }
    });
    actionBar.appendChild(addAllBtn);

    if (tracks.length > 0 && !isMobile()) {
      const exportBtn = document.createElement("button");
      exportBtn.id = "pl-export-btn";
      exportBtn.className = "gr-btn gr-btn--sm pl-action-btn";
      exportBtn.textContent = t("Export M3U");
      exportBtn.title = t("Save as a file for Winamp, foobar2000 or VLC");
      exportBtn.addEventListener("click", () => exportFile(playlistId));
      actionBar.appendChild(exportBtn);
    }
    const missing = tracks.filter((x) => x.source === MISSING);
    if (missing.length > 0) {
      const findBtn = document.createElement("button");
      findBtn.id = "pl-find-btn";
      findBtn.className = "gr-btn gr-btn--sm pl-action-btn";
      findBtn.textContent = t("Find missing: {n}", { n: missing.length });
      findBtn.title = t("Look again for the tracks that were not found");
      findBtn.addEventListener("click", () => findMissing(playlistId, missing, findBtn));
      actionBar.appendChild(findBtn);
    }
    container.appendChild(actionBar);

    if (tracks.length === 0) {
      container.insertAdjacentHTML(
        "beforeend",
        `<div class="gr-empty">${t("Empty. Add the playing track or the queue, or add results from YouTube search")}</div>`,
      );
      setStatus(t("Tracks: {n}", { n: 0 }));
      return;
    }

    if (tracks.length >= FILTER_FROM) container.appendChild(trackFilter(container));

    const totalDuration = tracks.reduce((s, t) => s + t.duration, 0);
    setStatus(`${t("Tracks: {n}", { n: tracks.length })} · ${formatDuration(totalDuration)}`);

    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      const hasOriginal = t.original_title || t.original_artist;
      const originalInfo = hasOriginal
        ? `<span class="gr-meta" title="${escapeHtml(tr("Original: {v}", { v: `${t.original_artist || t.artist} · ${t.original_title || t.title}` }))}"> · ${escapeHtml(tr("was {v}", { v: t.original_title || t.title }))}</span>`
        : "";
      const albumInfo = t.album ? `<span class="gr-meta"> · ${escapeHtml(t.album)}</span>` : "";

      const row = document.createElement("div");
      row.className = `gr-row pl-track-row${t.source === MISSING ? " is-missing" : ""}`;
      row.dataset.find = `${t.artist} ${t.title} ${t.album}`.toLowerCase();
      row.innerHTML = `
        <span class="gr-row-meta" style="width:20px;text-align:right">${i + 1}</span>
        <span class="gr-grow">
          <span class="gr-row-title" style="display:block">${escapeHtml(t.title)}${originalInfo}${albumInfo}</span>
          <span class="gr-meta">${escapeHtml(t.artist)}</span>
        </span>
        <span class="gr-row-meta" title="${escapeHtml(t.source)}">${sourceLabel(t.source)}</span>
        <span class="gr-row-meta">${formatDuration(t.duration)}</span>
        <span class="gr-row-actions">
          ${canExport(t) ? `<button class="gr-btn gr-btn--icon pl-track-export" title="${tr("Export to Music")}" aria-label="${tr("Export to Music")}"><span class="gr-icon">${retroIcon("down")}</span></button>` : ""}
          ${t.source === MISSING && !isMobile() ? `<button class="gr-btn gr-btn--icon pl-track-net" title="${tr("Search the network")}" aria-label="${tr("Search the network")}"><span class="gr-icon">${retroIcon("search")}</span></button>` : ""}
          ${t.source === NETWORK ? `<button class="gr-btn gr-btn--icon pl-track-wrong" title="${tr("Not this song")}" aria-label="${tr("Not this song")}"><span class="gr-icon">${retroIcon("refresh")}</span></button>` : ""}
          <button class="gr-btn gr-btn--icon pl-track-rename" title="${tr("Rename")}" aria-label="${tr("Rename")}"><span class="gr-icon">${retroIcon("edit")}</span></button>
          <button class="gr-btn gr-btn--icon pl-track-del" title="${tr("Remove from playlist")}" aria-label="${tr("Remove from playlist")}"><span class="gr-icon">${retroIcon("close")}</span></button>
        </span>
      `;

      row.addEventListener("click", (e) => {
        const target = e.target as HTMLElement;
        if (target.closest(".gr-row-actions")) return;
        if (t.source === MISSING) {
          setStatus(tr("{title} was not found yet", { title: t.title }));
          return;
        }
        playPlaylist(tracks, i);
      });

      row.querySelector(".pl-track-export")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          const where = await exportToMusic(t.source_id);
          setStatus(tr("Copied to {where}", { where }), "ok");
          track("track_export_music", {});
        } catch (err) {
          trackError(err, { action: "export_to_music" });
          setStatus(tr("Could not copy the track. {v}", { v: errorText(err) }), "error");
        }
      });

      row.querySelector(".pl-track-net")?.addEventListener("click", (e) => {
        e.stopPropagation();
        openNetworkSearch({ artist: t.artist, title: t.title, duration: t.duration }, async (path) => {
          await updateTrackSource(t.id, NETWORK, path);
          if (panel && currentPlaylistId === playlistId) await renderTracks(playlistId);
        });
      });

      row.querySelector(".pl-track-wrong")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!(await askYes(tr("The file will be deleted and not offered again. The song stays in the playlist to be looked for anew. Delete the file?"), tr("Delete"), { title: tr("Not this song") }))) return;
        try {
          await invoke("p2p_not_it", { path: t.source_id });
          await renderTracks(playlistId);
        } catch (err) {
          trackError(err, { action: "p2p_not_it" });
          setStatus(tr("Could not delete the file. {v}", { v: errorText(err) }), "error");
        }
      });

      row.querySelector(".pl-track-rename")!.addEventListener("click", async (e) => {
        e.stopPropagation();
        const names = await askFields([
          { label: tr("Track title"), value: t.title },
          { label: tr("Artist"), value: t.artist },
        ]);
        if (!names) return;
        const [newTitle, newArtist] = names;
        try {
          await renameTrack(t.id, newTitle || undefined, newArtist || undefined);
          await renderTracks(playlistId);
        } catch (err) {
          trackError(err, { action: "rename_track" });
          setStatus(tr("Could not rename the track: {v}", { v: errorText(err) }), "error");
        }
      });

      row.querySelector(".pl-track-del")!.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          await removeTrackFromPlaylist(t.id);
          await renderTracks(playlistId);
          await renderPlaylists();
        } catch (err) {
          trackError(err, { action: "remove_track" });
          setStatus(tr("Could not remove the track: {v}", { v: errorText(err) }), "error");
        }
      });

      container.appendChild(row);
    }
    listKeys(container, ".pl-track-row");
  } catch (e) {
    showLoadError(container, { what: t("Could not load the playlist"), error: e, context: "playlists.load_tracks", retry: () => renderTracks(playlistId) });
  }
}

/** Looks again for the tracks an import did not find. */
async function findMissing(playlistId: string, missing: PlaylistTrack[], btn: HTMLButtonElement) {
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const found = await findAll(
      missing,
      ({ done, total }) => setStatus(t("Finding tracks: {done} of {total}", { done, total }), "info"),
      undefined,
      // What the network has waits for the user's word.
      async (i, f) => { if (!f.offer) await updateTrackSource(missing[i]!.id, f.source, f.source_id); },
    );
    const offers = missing.flatMap((want, i) => (found[i]?.offer ? [{ trackId: want.id, want, offer: found[i].offer }] : []));
    const here = found.filter(Boolean).length - offers.length;
    const n = here + (await takeOffers(offers, { found: here, missing: missing.length - here - offers.length }, (text) => setStatus(text, "info")));
    if (currentPlaylistId === playlistId) await renderTracks(playlistId);
    const left = here + offers.length - n;
    const text = n ? t("Found {n} of {total}", { n, total: missing.length }) : left ? "" : t("None of the tracks were found");
    setStatus([text, left ? t("Not downloaded from the network: {n}", { n: left }) : ""].filter(Boolean).join(". "), n ? "ok" : "info");
  } catch (e) {
    trackError(e, { action: "find_missing" });
    setStatus(t("Search failed") + ". " + errorText(e), "error");
  } finally {
    btn.disabled = false;
  }
}

function trackToWebamp(t: PlaylistTrack) {
  // Names given by hand stay as they are.
  const renamed = t.original_title || t.original_artist;
  return {
    metaData: renamed || t.source !== "youtube" ? { artist: t.artist, title: t.title } : trackNames(t.artist, t.title),
    url: entryUrl(t.source, t.source_id) ?? "",
    duration: t.duration,
  };
}

/** Plays the playlist, from the track at `start` on. */
function playPlaylist(tracks: PlaylistTrack[], start = 0) {
  if (!webampRef) return;
  const first = tracks[start];
  if (!first?.source_id && start > 0) return;
  const entries = tracks.filter((t) => t.source_id).map((t) => ({ t, entry: trackToWebamp(t) })).filter((x) => x.entry.url);
  const valid = entries.map((x) => x.t);
  const at = Math.max(0, first ? valid.indexOf(first) : 0);
  if (!playFrom(webampRef, entries.map((x) => x.entry), at, (ids) => restoreParts(ids, valid))) return;
  track("playlist_play", { track_count: valid.length });
  closePanel();
}

/** Public: add a track to a specific playlist (called from SearchOverlay) */
export async function addTrackToPlaylistByName(
  playlistName: string,
  trackInput: TrackInput
): Promise<void> {
  let playlists = await listPlaylists();
  let target = playlists.find((p) => p.name === playlistName);

  if (!target) {
    target = await createPlaylist(playlistName);
  }

  await addTrackToPlaylist(target.id, trackInput);
}
