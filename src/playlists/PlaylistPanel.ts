import { localAudioSrc } from "../lib/audio-src";
import {
  listPlaylists,
  createPlaylist,
  deletePlaylist,
  getPlaylistTracks,
  addTrackToPlaylist,
  removeTrackFromPlaylist,
  renameTrack,
  type PlaylistTrack,
  type TrackInput,
} from "../lib/tauri-ipc";
import { track, trackError } from "../lib/analytics";
import { escapeHtml, formatDuration } from "../lib/ui-utils";
import { retroPanel, setTone, errorText, mountPanel } from "../webamp/retro-ui";
import { retroIcon } from "../webamp/retro";
import type Webamp from "webamp";
import { isMobile } from "../lib/platform";
import { exportToMusic } from "../youtube/youtube-service";

/** On the phone, a downloaded file in GOAMP's storage can be copied to Music. */
function canExport(t: PlaylistTrack): boolean {
  return isMobile() && t.source === "local" && /^\//.test(t.source_id);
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
    default:
      return "File";
  }
}

function setStatus(text: string, tone: "ok" | "error" | "muted" | "info" = "muted") {
  setTone(document.getElementById("pl-status"), text, tone);
}

async function openPanel() {
  if (panel) return;

  const win = retroPanel({
    id: "playlist-panel-overlay",
    title: "Playlists",
    width: 520,
    onClose: closePanel,
    closeId: "pl-close-btn",
    closeLabel: "Close Playlists",
    bodyClass: "gr-body--flush",
  });
  panel = win.panel;
  win.body.innerHTML = `
    <div class="gr-row-inline" style="padding:8px">
      <button id="pl-new-btn" class="gr-btn gr-btn--sm"><span class="gr-icon">${retroIcon("plus")}</span>New playlist</button>
    </div>
    <div class="gr-row-inline" style="align-items:stretch;padding:0 8px 8px;gap:8px;height:320px;max-height:60vh">
      <div id="pl-list" class="gr-list" style="width:168px;flex:none"></div>
      <div id="pl-tracks" class="gr-list gr-grow"></div>
    </div>
    <div id="pl-status" class="gr-status">Select a playlist</div>
  `;

  mountPanel(panel);
  panel.style.display = "flex";

  document.getElementById("pl-new-btn")!.addEventListener("click", () => promptNewPlaylist());
  document.addEventListener("keydown", panelKeyHandler);

  await renderPlaylists();

  // Restore last selected playlist
  const lastId = localStorage.getItem("goamp_last_playlist_id");
  if (lastId && !currentPlaylistId) {
    currentPlaylistId = lastId;
    await renderPlaylists();
    await renderTracks(lastId);
  }
}

function panelKeyHandler(e: KeyboardEvent) {
  if (e.key === "Escape") closePanel();
}

function closePanel() {
  if (panel) {
    document.removeEventListener("keydown", panelKeyHandler);
    panel.remove();
    panel = null;
    currentPlaylistId = null;
  }
}

async function promptNewPlaylist() {
  const name = prompt("Playlist name");
  if (!name?.trim()) return;

  try {
    await createPlaylist(name.trim());
    track("playlist_created", { name: name.slice(0, 50) });
    await renderPlaylists();
  } catch (e) {
    trackError(e, { action: "create_playlist" });
    setStatus(`Could not create the playlist: ${errorText(e)}`, "error");
  }
}

async function renderPlaylists() {
  const container = document.getElementById("pl-list");
  if (!container) return;

  try {
    const playlists = await listPlaylists();
    container.innerHTML = "";

    if (playlists.length === 0) {
      container.innerHTML = `<div class="gr-empty">No playlists yet</div>`;
      return;
    }

    for (const pl of playlists) {
      const row = document.createElement("div");
      row.className = `gr-row${currentPlaylistId === pl.id ? " is-active" : ""}`;
      row.innerHTML = `
        <span class="gr-row-title">${escapeHtml(pl.name)}</span>
        <span class="gr-row-meta">${pl.track_count}</span>
        <button class="gr-btn gr-btn--icon pl-row-del" title="Delete playlist" aria-label="Delete playlist"><span class="gr-icon">${retroIcon("close")}</span></button>
      `;

      row.addEventListener("click", (e) => {
        if ((e.target as HTMLElement).closest(".pl-row-del")) return;
        currentPlaylistId = pl.id;
        localStorage.setItem("goamp_last_playlist_id", pl.id);
        renderPlaylists();
        renderTracks(pl.id);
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
        if (!confirm(`Delete the playlist ${pl.name}?`)) return;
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
          setStatus(`Could not delete the playlist: ${errorText(err)}`, "error");
        }
      });

      container.appendChild(row);
    }
  } catch (e) {
    container.innerHTML = `<div class="gr-msg gr-tone-error" style="padding:8px">${escapeHtml(`Error: ${errorText(e)}`)}</div>`;
  }
}

/** Get current tracks from Webamp Redux store */
function getWebampTracks(): { title: string; artist: string; duration: number; url: string }[] {
  if (!webampRef) return [];
  const store = (webampRef as any).store;
  if (!store) return [];
  const state = store.getState();
  const tracks = state?.playlist?.tracks || {};
  const order: string[] = state?.playlist?.trackOrder || [];
  return order
    .map((id: string) => tracks[id])
    .filter(Boolean)
    .map((t: any) => ({
      title: t.title || t.defaultName || "Unknown",
      artist: t.artist || "",
      duration: t.duration || 0,
      url: t.url || "",
    }));
}

function webampTrackToInput(t: { title: string; artist: string; duration: number; url: string }): TrackInput {
  const isYoutube = t.url.includes("audio_cache");
  return {
    title: t.title,
    artist: t.artist,
    duration: t.duration,
    source: isYoutube ? "youtube" : "local",
    source_id: t.url,
  };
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

    if (tracks.length > 0) {
      const playAllBtn = document.createElement("button");
      playAllBtn.className = "gr-btn gr-btn--sm gr-btn--primary pl-play-all";
      playAllBtn.innerHTML = `<span class="gr-icon">${retroIcon("play")}</span>Play all`;
      playAllBtn.addEventListener("click", () => playPlaylist(tracks));
      actionBar.appendChild(playAllBtn);
    }

    const addCurrentBtn = document.createElement("button");
    addCurrentBtn.className = "gr-btn gr-btn--sm pl-action-btn";
    addCurrentBtn.innerHTML = `<span class="gr-icon">${retroIcon("plus")}</span>Playing track`;
    addCurrentBtn.title = "Add the playing track";
    addCurrentBtn.addEventListener("click", async () => {
      const wTracks = getWebampTracks();
      const store = (webampRef as any)?.store;
      const currentIndex = store?.getState()?.playlist?.currentTrack;
      const currentTrack = currentIndex != null && currentIndex < wTracks.length
        ? wTracks[currentIndex]
        : wTracks[0];
      if (!currentTrack) {
        setStatus("Nothing is playing");
        return;
      }
      try {
        await addTrackToPlaylist(playlistId, webampTrackToInput(currentTrack));
        await renderTracks(playlistId);
        await renderPlaylists();
        setStatus(`Added ${currentTrack.title}`, "ok");
      } catch (e) {
        trackError(e, { action: "add_current_track" });
        setStatus(`Could not add the track: ${errorText(e)}`, "error");
      }
    });
    actionBar.appendChild(addCurrentBtn);

    const addAllBtn = document.createElement("button");
    addAllBtn.className = "gr-btn gr-btn--sm pl-action-btn";
    addAllBtn.innerHTML = `<span class="gr-icon">${retroIcon("plus")}</span>Whole queue`;
    addAllBtn.title = "Add every track in the queue";
    addAllBtn.addEventListener("click", async () => {
      const wTracks = getWebampTracks();
      if (wTracks.length === 0) {
        setStatus("The queue is empty");
        return;
      }
      try {
        for (const t of wTracks) {
          await addTrackToPlaylist(playlistId, webampTrackToInput(t));
        }
        await renderTracks(playlistId);
        await renderPlaylists();
        setStatus(`Added ${wTracks.length} tracks`, "ok");
        track("playlist_add_all", { count: wTracks.length });
      } catch (e) {
        trackError(e, { action: "add_all_tracks" });
        setStatus(`Could not add the queue: ${errorText(e)}`, "error");
      }
    });
    actionBar.appendChild(addAllBtn);
    container.appendChild(actionBar);

    if (tracks.length === 0) {
      container.insertAdjacentHTML(
        "beforeend",
        `<div class="gr-empty">Empty. Add the playing track or the queue, or add results from YouTube search</div>`,
      );
      setStatus("0 tracks");
      return;
    }

    const totalDuration = tracks.reduce((s, t) => s + t.duration, 0);
    setStatus(`${tracks.length} ${tracks.length === 1 ? "track" : "tracks"} · ${formatDuration(totalDuration)}`);

    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      const hasOriginal = t.original_title || t.original_artist;
      const originalInfo = hasOriginal
        ? `<span class="gr-meta" title="Original: ${escapeHtml(t.original_artist || t.artist)} · ${escapeHtml(t.original_title || t.title)}"> · was ${escapeHtml(t.original_title || t.title)}</span>`
        : "";
      const albumInfo = t.album ? `<span class="gr-meta"> · ${escapeHtml(t.album)}</span>` : "";

      const row = document.createElement("div");
      row.className = "gr-row pl-track-row";
      row.innerHTML = `
        <span class="gr-row-meta" style="width:20px;text-align:right">${i + 1}</span>
        <span class="gr-grow">
          <span class="gr-row-title" style="display:block">${escapeHtml(t.title)}${originalInfo}${albumInfo}</span>
          <span class="gr-meta">${escapeHtml(t.artist)}</span>
        </span>
        <span class="gr-row-meta" title="${escapeHtml(t.source)}">${sourceLabel(t.source)}</span>
        <span class="gr-row-meta">${formatDuration(t.duration)}</span>
        <span class="gr-row-actions">
          ${canExport(t) ? `<button class="gr-btn gr-btn--icon pl-track-export" title="Export to Music" aria-label="Export to Music"><span class="gr-icon">${retroIcon("down")}</span></button>` : ""}
          <button class="gr-btn gr-btn--icon pl-track-rename" title="Rename" aria-label="Rename"><span class="gr-icon">${retroIcon("edit")}</span></button>
          <button class="gr-btn gr-btn--icon pl-track-del" title="Remove from playlist" aria-label="Remove from playlist"><span class="gr-icon">${retroIcon("close")}</span></button>
        </span>
      `;

      row.addEventListener("click", (e) => {
        const target = e.target as HTMLElement;
        if (
          target.closest(".pl-track-del") ||
          target.closest(".pl-track-rename") ||
          target.closest(".pl-track-export")
        ) return;
        playSingleTrack(t);
      });

      row.querySelector(".pl-track-export")?.addEventListener("click", async (e) => {
        e.stopPropagation();
        try {
          const where = await exportToMusic(t.source_id);
          setStatus(`Exported: ${where}`, "ok");
          track("track_export_music", {});
        } catch (err) {
          trackError(err, { action: "export_to_music" });
          setStatus(`Export failed: ${errorText(err)}`, "error");
        }
      });

      row.querySelector(".pl-track-rename")!.addEventListener("click", async (e) => {
        e.stopPropagation();
        const newTitle = prompt("Track title", t.title);
        if (newTitle === null) return;
        const newArtist = prompt("Artist", t.artist);
        if (newArtist === null) return;
        try {
          await renameTrack(t.id, newTitle || undefined, newArtist || undefined);
          await renderTracks(playlistId);
        } catch (err) {
          trackError(err, { action: "rename_track" });
          setStatus(`Could not rename the track: ${errorText(err)}`, "error");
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
          setStatus(`Could not remove the track: ${errorText(err)}`, "error");
        }
      });

      container.appendChild(row);
    }
  } catch (e) {
    container.innerHTML = `<div class="gr-msg gr-tone-error" style="padding:8px">${escapeHtml(`Error: ${errorText(e)}`)}</div>`;
  }
}

async function trackToWebamp(t: PlaylistTrack) {
  // source_id is saved as Tauri asset URL — use directly, don't double-wrap
  const url = t.source_id.startsWith("http") ? t.source_id : localAudioSrc(t.source_id);
  return {
    metaData: { artist: t.artist, title: t.title },
    url,
    duration: t.duration,
  };
}

async function playPlaylist(tracks: PlaylistTrack[]) {
  if (!webampRef || tracks.length === 0) return;
  const webampTracks = await Promise.all(tracks.map(trackToWebamp));
  const valid = webampTracks.filter((t) => t.url);
  if (valid.length === 0) return;
  webampRef.setTracksToPlay(valid);
  track("playlist_play", { track_count: valid.length });
  closePanel();
}

async function playSingleTrack(t: PlaylistTrack) {
  if (!webampRef) return;
  const wt = await trackToWebamp(t);
  if (!wt.url) return;
  webampRef.setTracksToPlay([wt]);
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
