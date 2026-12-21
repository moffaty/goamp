import { genreName } from "../i18n/genres";
import { isExternalPlaylist, importExternalPlaylist } from "../youtube/external-import";
import { logError } from "../lib/errors";
import { isSkipEnabled, setSkipEnabled } from "../sponsorblock/skip";
import { isChaptersEnabled, setChaptersEnabled } from "../youtube/chapters";
import {
  listGenres,
  getTracksByGenre,
  youtubeSetCookies,
  youtubeGetCookies,
  youtubeClearCookies,
  youtubeGetPlaylist,
  type PlaylistTrack,
} from "../lib/tauri-ipc";
import { extractAudio, extractAudioUrl } from "../youtube/youtube-service";
import { convertFileSrc } from "@tauri-apps/api/core";
import { escapeHtml, formatDuration } from "../lib/ui-utils";
import { retroPanel, setTone, errorText, mountPanel, showLoadError } from "../webamp/retro-ui";
import { retroIcon } from "../webamp/retro";
import { open } from "@tauri-apps/plugin-dialog";
import type Webamp from "webamp";
import { t } from "../i18n";

let panel: HTMLDivElement | null = null;
let visible = false;
let webampRef: Webamp | null = null;

export function initGenrePanel(webamp: Webamp) {
  webampRef = webamp;
}

export function toggleGenrePanel() {
  if (!panel) createPanel();
  visible = !visible;
  panel!.style.display = visible ? "flex" : "none";
  if (visible) renderGenreList();
}

function createPanel() {
  const win = retroPanel({
    id: "genre-panel-overlay",
    title: t("Genres"),
    width: 440,
    onClose: () => toggleGenrePanel(),
    closeId: "genre-close",
    closeLabel: t("Close Genres"),
  });
  panel = win.panel;
  win.body.innerHTML = `<div id="genre-content" class="gr-section"></div>`;
  mountPanel(panel);
}

async function renderGenreList() {
  const content = panel?.querySelector("#genre-content") as HTMLDivElement;
  if (!content) return;

  content.innerHTML = `<div class="gr-empty">${t("Loading genres")}</div>`;

  try {
    const genres = await listGenres();
    if (genres.length === 0) {
      content.innerHTML = `
        <div class="gr-empty">
          ${t("No genres yet. They are collected from your tracks, so import a YouTube or SoundCloud playlist to fill this list")}
        </div>
      `;
      return;
    }

    content.innerHTML = `
      <span class="gr-meta">${t("Genres in your library: {n}", { n: genres.length })}</span>
      <div id="genre-grid" class="gr-chips">
        ${genres.map((g) => `<button class="gr-btn gr-btn--sm genre-btn" data-genre="${escapeHtml(g)}">${escapeHtml(genreName(g))}</button>`).join("")}
      </div>
    `;

    content.querySelectorAll(".genre-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const genre = (btn as HTMLElement).dataset.genre || "";
        renderGenreTracks(genre);
      });
    });
  } catch (e) {
    showLoadError(content, { what: t("Could not load genres"), error: e, context: "genres.load", retry: () => renderGenreList() });
  }
}

async function renderGenreTracks(genre: string) {
  const content = panel?.querySelector("#genre-content") as HTMLDivElement;
  if (!content) return;

  content.innerHTML = `<div class="gr-empty">${t("Loading tracks")}</div>`;

  try {
    const tracks = await getTracksByGenre(genre);

    content.innerHTML = `
      <div class="gr-section-head">
        <span class="gr-section-title">${escapeHtml(genreName(genre))} <span class="gr-meta gr-mono">${tracks.length}</span></span>
        <div class="gr-row-inline">
          <button id="genre-back" class="gr-btn gr-btn--sm">${t("Back")}</button>
          <button id="genre-play-all" class="gr-btn gr-btn--sm gr-btn--primary"><span class="gr-icon">${retroIcon("play")}</span>${t("Play all")}</button>
        </div>
      </div>
      <div id="genre-track-list" class="gr-list" style="max-height:55vh">
        ${tracks.map((t, i) => `
          <div class="gr-row genre-track" data-idx="${i}">
            <span class="gr-row-title">${escapeHtml(t.title)}<span class="gr-meta"> · ${escapeHtml(t.artist)}</span></span>
            <span class="gr-row-meta">${sourceLabel(t.source)}</span>
            <span class="gr-row-meta">${formatDuration(t.duration)}</span>
          </div>
        `).join("")}
      </div>
    `;

    content.querySelector("#genre-back")!.addEventListener("click", () => renderGenreList());

    content.querySelector("#genre-play-all")!.addEventListener("click", async () => {
      await playTracks(tracks);
      if (visible) toggleGenrePanel();
    });

    content.querySelectorAll(".genre-track").forEach((row) => {
      row.addEventListener("click", async () => {
        const idx = parseInt((row as HTMLElement).dataset.idx || "0");
        await playTracks([tracks[idx]]);
        if (visible) toggleGenrePanel();
      });
    });
  } catch (e) {
    showLoadError(content, { what: t("Could not load the tracks"), error: e, context: "genres.load_tracks", retry: () => renderGenreTracks(genre) });
  }
}

function sourceLabel(source: string): string {
  switch (source) {
    case "youtube": return "YT";
    case "soundcloud": return "SC";
    case "bandcamp": return "BC";
    default: return "File";
  }
}

async function playTracks(tracks: PlaylistTrack[]) {
  if (!webampRef || tracks.length === 0) return;

  const webampTracks = await Promise.all(
    tracks.map(async (t) => {
      let url: string;
      if (t.source === "youtube") {
        try {
          const filePath = t.source_id.startsWith("/") || t.source_id.includes(":\\")
            ? t.source_id
            : await extractAudio(t.source_id);
          url = convertFileSrc(filePath);
        } catch {
          url = "";
        }
      } else if (t.source === "soundcloud") {
        try {
          const filePath = await extractAudioUrl(t.source_id);
          url = convertFileSrc(filePath);
        } catch {
          url = "";
        }
      } else {
        url = convertFileSrc(t.source_id);
      }
      return {
        metaData: { artist: t.artist || "Unknown", title: t.title },
        url,
        duration: t.duration,
      };
    }),
  );

  webampRef.setTracksToPlay(webampTracks.filter((t) => t.url));
}

// ─── YouTube Settings (cookies + playlist import) ───

let ytSettingsPanel: HTMLElement | null = null;

/** Builds the YouTube tab of Settings into `root`; returns its on-show refresh. */
export function mountYouTubeSettings(root: HTMLElement): () => void {
  ytSettingsPanel = root;
  root.innerHTML = `
    <section class="gr-section">
      <div class="gr-section-head">
        <span class="gr-section-title">${t("Sign-in cookies")}</span>
        <span id="yt-cookies-status" class="gr-meta"></span>
      </div>
      <span class="gr-hint">${t("Export cookies from your browser as cookies.txt (Netscape format) to play private playlists and age-restricted videos")}</span>
      <div class="gr-row-inline">
        <button id="yt-cookies-browse" class="gr-btn gr-btn--primary gr-grow">${t("Choose cookies.txt")}</button>
        <button id="yt-cookies-clear" class="gr-btn">${t("Clear")}</button>
      </div>
      <div id="yt-cookies-msg" class="gr-msg"></div>
    </section>

    <section class="gr-section">
      <label class="gr-row gr-check">
        <input id="yt-sponsorblock" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Skip non-music parts")}</span>
          <span class="gr-hint">${t("Jumps over talking, sponsor reads and subscribe reminders that SponsorBlock users marked in the video")}</span>
        </span>
      </label>
      <label class="gr-row gr-check">
        <input id="yt-chapters" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Split long videos into songs")}</span>
          <span class="gr-hint">${t("A mix or a concert with chapters becomes one playlist entry per song")}</span>
        </span>
      </label>
    </section>

    <section class="gr-section">
      <span class="gr-section-title">${t("Import a playlist")}</span>
      <div class="gr-row-inline">
        <input id="yt-playlist-url" class="gr-input" type="text" placeholder="${t("YouTube, Spotify or Yandex Music playlist link")}" />
        <button id="yt-playlist-import" class="gr-btn gr-btn--primary">${t("Import")}</button>
      </div>
      <div id="yt-import-msg" class="gr-msg"></div>
    </section>
  `;

  const skip = ytSettingsPanel.querySelector<HTMLInputElement>("#yt-sponsorblock")!;
  skip.checked = isSkipEnabled();
  skip.addEventListener("change", () => setSkipEnabled(skip.checked));
  const chapters = ytSettingsPanel.querySelector<HTMLInputElement>("#yt-chapters")!;
  chapters.checked = isChaptersEnabled();
  chapters.addEventListener("change", () => setChaptersEnabled(chapters.checked));

  // Cookies browse
  ytSettingsPanel.querySelector("#yt-cookies-browse")!.addEventListener("click", async () => {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Cookies", extensions: ["txt"] }],
    });
    if (selected) {
      const path = typeof selected === "string" ? selected : selected;
      try {
        await youtubeSetCookies(path as string);
        setYtMsg("yt-cookies-msg", t("Saved {path}", { path }), "ok");
        refreshYtStatus();
      } catch (e) {
        setYtMsg("yt-cookies-msg", t("Error: {v}", { v: errorText(e) }), "error");
      }
    }
  });

  // Cookies clear
  ytSettingsPanel.querySelector("#yt-cookies-clear")!.addEventListener("click", async () => {
    await youtubeClearCookies();
    setYtMsg("yt-cookies-msg", t("Cookies cleared"), "muted");
    refreshYtStatus();
  });

  // Playlist import
  ytSettingsPanel.querySelector("#yt-playlist-import")!.addEventListener("click", async () => {
    const input = ytSettingsPanel?.querySelector("#yt-playlist-url") as HTMLInputElement;
    const url = input?.value.trim();
    if (!url) return;
    if (isExternalPlaylist(url)) {
      // One import at a time: a second click would make a second playlist
      const btn = ytSettingsPanel?.querySelector<HTMLButtonElement>("#yt-playlist-import");
      if (btn?.disabled) return;
      if (btn) btn.disabled = true;
      setYtMsg("yt-import-msg", t("Fetching the playlist"), "info");
      try {
        const r = await importExternalPlaylist(url, ({ done, total }) =>
          setYtMsg("yt-import-msg", t("Finding tracks on YouTube: {done} of {total}", { done, total }), "info"));
        if (r.added === 0) {
          setYtMsg("yt-import-msg", t("No tracks were found on YouTube"), "muted");
          return;
        }
        const missing = r.missing.length
          ? " " + t("Not found: {list}", { list: r.missing.slice(0, 5).map((m) => `${m.artist} – ${m.title}`).join("; ") + (r.missing.length > 5 ? "…" : "") })
          : "";
        setYtMsg("yt-import-msg", t("Imported {n} tracks into {name}", { n: r.added, name: r.name }) + missing, "ok");
        input.value = "";
      } catch (e) {
        logError(e, "import.external");
        setYtMsg("yt-import-msg", t("Could not import: {v}", { v: errorText(e) }), "error");
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }
    setYtMsg("yt-import-msg", t("Fetching the playlist"), "info");

    try {
      const tracks = await youtubeGetPlaylist(url);
      if (tracks.length === 0) {
        setYtMsg("yt-import-msg", t("This playlist has no tracks"), "muted");
        return;
      }

      // Import tracks into a new GOAMP playlist
      const { createPlaylist, addTrackToPlaylist } = await import("../lib/tauri-ipc");
      const name = `YouTube Import (${tracks.length})`;
      const playlist = await createPlaylist(name);

      for (const t of tracks) {
        await addTrackToPlaylist(playlist.id, {
          title: t.title,
          artist: t.channel,
          duration: t.duration,
          source: "youtube",
          source_id: t.id,
          genre: t.genre || "",
        });
      }

      setYtMsg("yt-import-msg", t("Imported {n} tracks into {name}", { n: tracks.length, name }), "ok");
      input.value = "";
    } catch (e) {
      setYtMsg("yt-import-msg", t("Error: {v}", { v: errorText(e) }), "error");
    }
  });

  return () => void refreshYtStatus();
}

function setYtMsg(id: string, text: string, tone: "ok" | "error" | "muted" | "info") {
  setTone(ytSettingsPanel?.querySelector(`#${id}`), text, tone);
}

async function refreshYtStatus() {
  try {
    const path = await youtubeGetCookies();
    const badge = ytSettingsPanel?.querySelector("#yt-cookies-status") as HTMLSpanElement;
    if (badge) {
      if (path) {
        setTone(badge, t("Active"), "ok");
      } else {
        setTone(badge, t("Not set"), "muted");
      }
    }
  } catch {
    // ignore
  }
}
