import { isMobile } from "../lib/platform";
import { listKeys } from "../lib/list-keys";
import {
  radioSearch,
  radioByTag,
  radioTags,
  radioAddFavorite,
  radioRemoveFavorite,
  radioListFavorites,
  radioAddCustom,
  radioRemoveCustom,
  radioListCustom,
  radioPlay,
  radioStop,
  radioNowPlaying,
  radioListCached,
  radioSaveSegment,
  radioSaveLastSecs,
  type RadioStation,
  type RadioTag,
  type RadioNowPlaying,
  type CachedSegment,
} from "../lib/tauri-ipc";
import { logError } from "../lib/errors";
import { escapeHtml, formatDuration, wireDismiss } from "../lib/ui-utils";
import { listen } from "@tauri-apps/api/event";
import { retroPanel, setTone, errorText, mountPanel, showLoadError, mobileStack } from "../webamp/retro-ui";
import { retroIcon } from "../webamp/retro";
import { playNow } from "../player/play-next";
import { showStatus } from "../features/autoplay/autoplay-status";
import { bindRadioElement, openRadioStream, reviveRadioStream, type StreamDeps } from "./radio-stream";
import { rememberStation, setStationReviver } from "./radio-queue";
import type Webamp from "webamp";
import { t } from '../i18n'

let panel: HTMLDivElement | null = null;
let visible = false;
let webampRef: Webamp | null = null;
let currentView: "browse" | "search" | "favorites" | "custom" | "playing" = "browse";
let cachedTags: RadioTag[] = [];
let isPlaying = false;
let nowPlaying: RadioNowPlaying | null = null;
let nowPlayingInterval: ReturnType<typeof setInterval> | null = null;

export function initRadioPanel(webamp: Webamp) {
  webampRef = webamp;
  bindRadioElement((webamp as any).media?._source?._audio);
  // Listen for track changes from ICY metadata
  listen<RadioNowPlaying>("radio-track-change", (event) => {
    nowPlaying = event.payload;
    updateNowPlaying();
  });
}

export function toggleRadioPanel() {
  if (!panel) createPanel();
  visible = !visible;
  panel!.style.display = visible ? "flex" : "none";
  if (visible) {
    if (isPlaying) {
      renderPlaying();
    } else {
      renderBrowse();
    }
  }
}

function createPanel() {
  const win = retroPanel({
    id: "radio-panel-overlay",
    title: t("Internet radio"),
    width: 480,
    onClose: () => toggleRadioPanel(),
    closeId: "radio-close",
    closeLabel: t("Close Internet Radio"),
  });
  panel = win.panel;
  win.body.innerHTML = `
    <div class="gr-section-head">
      <div id="radio-nav" class="gr-tabs" role="tablist">
        <button class="gr-tab radio-nav-btn" data-view="browse">${t("Browse")}</button>
        <button class="gr-tab radio-nav-btn" data-view="search">${t("Search")}</button>
        <button class="gr-tab radio-nav-btn" data-view="favorites">${t("Favorites")}</button>
        <button class="gr-tab radio-nav-btn" data-view="custom">${t("Custom")}</button>
        <button class="gr-tab radio-nav-btn" data-view="playing">${t("Now playing")}</button>
      </div>
      <span id="radio-live-badge" class="gr-meta gr-tone-ok gr-row-inline" style="display:none"><span class="gr-icon">${retroIcon("dot")}</span>${t("On air")}</span>
    </div>
    <div id="radio-content" class="gr-section"></div>
  `;

  mountPanel(panel);

  wireDismiss(panel, () => { if (visible) toggleRadioPanel(); });

  panel.querySelectorAll(".radio-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const view = (btn as HTMLElement).dataset.view as typeof currentView;
      setActiveTab(view);
      switch (view) {
        case "browse": renderBrowse(); break;
        case "search": renderSearch(); break;
        case "favorites": renderFavorites(); break;
        case "custom": renderCustom(); break;
        case "playing": renderPlaying(); break;
      }
    });
  });
}

/** Grows with every view: a slower answer to an earlier one is not drawn. */
let turn = 0;

const STATIONS = "radio-stations";

function setActiveTab(view: typeof currentView) {
  turn++;
  mobileStack.remove(STATIONS);
  currentView = view;
  panel?.querySelectorAll(".radio-nav-btn").forEach((btn) => {
    const v = (btn as HTMLElement).dataset.view;
    const active = v === view;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
}

function content(): HTMLDivElement {
  return panel?.querySelector("#radio-content") as HTMLDivElement;
}

// ─── Browse by genre ───

async function renderBrowse() {
  const el = content();
  if (!el) return;
  setActiveTab("browse");
  const mine = turn;

  el.innerHTML = `<div class="gr-empty">${t("Loading genres")}</div>`;

  try {
    if (cachedTags.length === 0) {
      cachedTags = await radioTags();
    }
    if (mine !== turn) return;

    // Group popular tags
    const popular = cachedTags.slice(0, 60);

    el.innerHTML = `
      <span class="gr-meta">${t("Genres: {n}. Pick one to see its stations", { n: cachedTags.length })}</span>
      <div class="gr-chips">
        ${popular.map((t) => `
          <button class="gr-btn gr-btn--sm radio-tag-btn" data-tag="${escapeHtml(t.name)}">
            ${escapeHtml(t.name)}<span class="gr-meta gr-mono">${t.stationcount}</span>
          </button>
        `).join("")}
      </div>
    `;

    el.querySelectorAll(".radio-tag-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tag = (btn as HTMLElement).dataset.tag || "";
        renderStationsByTag(tag);
      });
    });
  } catch (e) {
    if (mine !== turn) return;
    showLoadError(el, { what: t("Could not load the station genres"), error: e, context: "radio.load_tags", retry: () => renderBrowse() });
  }
}

async function renderStationsByTag(tag: string) {
  const el = content();
  if (!el) return;

  const mine = ++turn;
  // On a phone back returns to the genres, not to the player.
  if (isMobile()) mobileStack.push({ id: STATIONS, close: () => void renderBrowse() });
  el.innerHTML = `<div class="gr-empty">${t("Loading stations")}</div>`;

  try {
    const stations = await radioByTag(tag, 100);
    if (mine !== turn) return;
    renderStationList(el, stations, escapeHtml(tag), () => renderBrowse());
  } catch (e) {
    if (mine !== turn) return;
    showLoadError(el, { what: t("Could not load the stations"), error: e, context: "radio.load_by_tag", retry: () => renderStationsByTag(tag) });
  }
}

// ─── Search ───

async function renderSearch() {
  const el = content();
  if (!el) return;
  setActiveTab("search");

  const lastQuery = localStorage.getItem("goamp_radio_query") || "";

  el.innerHTML = `
    <div class="gr-row-inline">
      <input id="radio-search-input" class="gr-input" type="text" enterkeyhint="search" placeholder="${t("Station name")}" value="${escapeHtml(lastQuery)}" />
      <button id="radio-search-btn" class="gr-btn gr-btn--primary">${t("Search")}</button>
    </div>
    <div id="radio-search-results" class="gr-section"><span class="gr-hint">${isMobile() ? t("Type a station name") : t("Type a station name and press Enter")}</span></div>
  `;

  const input = el.querySelector("#radio-search-input") as HTMLInputElement;
  const doSearch = async () => {
    const q = input.value.trim();
    if (!q) return;
    const mine = ++turn;
    localStorage.setItem("goamp_radio_query", q);
    const results = el.querySelector("#radio-search-results") as HTMLDivElement;
    results.innerHTML = `<div class="gr-empty">${t("Searching")}</div>`;
    try {
      const stations = await radioSearch(q, undefined, undefined, 50);
      if (mine !== turn) return;
      renderStationList(results, stations, t("Results for {q}", { q: escapeHtml(q) }));
    } catch (e) {
      if (mine !== turn) return;
      showLoadError(results, { what: t("Search failed"), error: e, context: "radio.search", retry: doSearch });
    }
  };

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") doSearch();
  });
  el.querySelector("#radio-search-btn")!.addEventListener("click", doSearch);
  setTimeout(() => input.focus(), 50);
}

// ─── Favorites ───

async function renderFavorites() {
  const el = content();
  if (!el) return;
  setActiveTab("favorites");
  const mine = turn;

  el.innerHTML = `<div class="gr-empty">${t("Loading favorites")}</div>`;

  try {
    const stations = await radioListFavorites();
    if (mine !== turn) return;
    if (stations.length === 0) {
      el.innerHTML = `<div class="gr-empty">${t("No favorite stations yet. Star one in Browse or Search")}</div>`;
      return;
    }
    renderStationList(el, stations, t("Favorites"), undefined, true);
  } catch (e) {
    if (mine !== turn) return;
    showLoadError(el, { what: t("Could not load favorite stations"), error: e, context: "radio.load_favorites", retry: () => renderFavorites() });
  }
}

// ─── Custom stations ───

async function renderCustom() {
  const el = content();
  if (!el) return;
  setActiveTab("custom");
  const mine = turn;

  el.innerHTML = `<div class="gr-empty">${t("Loading")}</div>`;

  try {
    const stations = await radioListCustom();
    if (mine !== turn) return;

    el.innerHTML = `
      <section class="gr-section">
        <span class="gr-section-title">${t("Add a station")}</span>
        <div class="gr-row-inline">
          <input id="radio-custom-name" class="gr-input" type="text" placeholder="${t("Name")}" />
          <input id="radio-custom-tags" class="gr-input" type="text" placeholder="${t("Genre, optional")}" style="flex:0 0 136px" />
        </div>
        <div class="gr-row-inline">
          <input id="radio-custom-url" class="gr-input" type="text" placeholder="${t("Stream URL")}" />
          <button id="radio-custom-add" class="gr-btn gr-btn--primary">${t("Add")}</button>
        </div>
        <div id="radio-custom-msg" class="gr-msg"></div>
      </section>
      <section id="radio-custom-list" class="gr-section">
        ${stations.length === 0 ? `<div class="gr-empty">${t("No custom stations yet")}</div>` : ""}
      </section>
    `;

    if (stations.length > 0) {
      const listEl = el.querySelector("#radio-custom-list") as HTMLDivElement;
      renderStationList(listEl, stations, t("Your stations"), undefined, false, true);
    }

    el.querySelector("#radio-custom-add")!.addEventListener("click", async () => {
      const name = (el.querySelector("#radio-custom-name") as HTMLInputElement).value.trim();
      const url = (el.querySelector("#radio-custom-url") as HTMLInputElement).value.trim();
      const tags = (el.querySelector("#radio-custom-tags") as HTMLInputElement).value.trim();
      if (!name || !url) {
        setTone(el.querySelector("#radio-custom-msg"), name ? t("Enter the stream URL") : t("Enter a name"), "error");
        el.querySelector<HTMLInputElement>(name ? "#radio-custom-url" : "#radio-custom-name")!.focus();
        return;
      }
      try {
        await radioAddCustom(name, url, tags || undefined);
        renderCustom();
      } catch (e) {
        logError(e, "radio.add_custom");
        setTone(el.querySelector("#radio-custom-msg"), t("Could not add the station: {v}", { v: errorText(e) }), "error");
      }
    });
  } catch (e) {
    if (mine !== turn) return;
    showLoadError(el, { what: t("Could not load your stations"), error: e, context: "radio.load_custom", retry: () => renderCustom() });
  }
}

// ─── Now Playing ───

async function renderPlaying() {
  const el = content();
  if (!el) return;
  setActiveTab("playing");

  if (!isPlaying) {
    el.innerHTML = `<div class="gr-empty">${t("Nothing playing. Pick a station in Browse to start")}</div>`;
    return;
  }

  const np = nowPlaying;
  const mine = turn;
  const segments = await radioListCached().catch(() => [] as CachedSegment[]);
  if (mine !== turn) return;
  // Drawn again when a new song starts: what was just saved stays said.
  const said = el.querySelector("#radio-save-msg")?.cloneNode(true);

  // The LCD is the panel's one bright element: what is on air right now.
  el.innerHTML = `
    <div class="gr-lcd">
      <div class="gr-lcd-dim gr-row-inline"><span class="gr-icon">${retroIcon("dot")}</span>${t("On air")}</div>
      <div class="gr-lcd-big" id="radio-np-station">${escapeHtml(np?.station_name || t("Unknown station"))}</div>
      <div id="radio-np-title">${escapeHtml(np?.title || t("Waiting for the track name"))}</div>
    </div>
    <div class="gr-row-inline">
      <button id="radio-stop-btn" class="gr-btn">${t("Stop")}</button>
      <button id="radio-save-30s" class="gr-btn">${t("Save last 30 s")}</button>
      <button id="radio-save-60s" class="gr-btn">${t("Save last 60 s")}</button>
    </div>
    <div id="radio-save-msg" class="gr-msg"></div>

    ${segments.length > 0 ? `
      <span class="gr-label">${t("Heard on this station. Save one to keep it")}</span>
      <div id="radio-segments" class="gr-list" style="max-height:40vh">
        ${segments.map((s) => `
          <div class="gr-row radio-segment-row" data-idx="${s.index}">
            <span class="gr-row-title">${escapeHtml(s.title)}</span>
            <span class="gr-row-meta">${formatDuration(s.duration_secs)}</span>
            <button class="gr-btn gr-btn--sm radio-save-seg" data-idx="${s.index}">${t("Save")}</button>
          </div>
        `).join("")}
      </div>
    ` : `<span class="gr-hint">${t("Tracks show up here as the station sends their names")}</span>`}
  `;

  if (said) el.querySelector("#radio-save-msg")!.replaceWith(said);

  el.querySelector("#radio-stop-btn")!.addEventListener("click", async () => {
    stopPlayer();
    await doStop();
  });

  el.querySelector("#radio-save-30s")!.addEventListener("click", () => saveLastSecs(30));
  el.querySelector("#radio-save-60s")!.addEventListener("click", () => saveLastSecs(60));

  el.querySelectorAll(".radio-save-seg").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const idx = parseInt((btn as HTMLElement).dataset.idx || "0");
      try {
        const path = await radioSaveSegment(idx);
        showSaveMsg(t("Saved to {path}", { path }));
      } catch (err) {
        logError(err, "radio.save_segment");
        showSaveMsg(t("Could not save: {v}", { v: errorText(err) }), true);
      }
    });
  });
}

async function saveLastSecs(secs: number) {
  try {
    const title = nowPlaying?.title || undefined;
    const path = await radioSaveLastSecs(secs, title);
    showSaveMsg(t("Saved {secs} s to {path}", { secs, path }));
  } catch (e) {
    logError(e, "radio.save_last");
    showSaveMsg(t("Could not save: {v}", { v: errorText(e) }), true);
  }
}

function showSaveMsg(msg: string, isError = false) {
  const el = panel?.querySelector("#radio-save-msg") as HTMLDivElement;
  if (el) {
    setTone(el, msg, isError ? "error" : "ok");
  }
}

function updateNowPlaying() {
  const titleEl = panel?.querySelector("#radio-np-title");
  if (titleEl && nowPlaying) {
    titleEl.textContent = nowPlaying.title || t("Waiting for the track name");
  }
  const stationEl = panel?.querySelector("#radio-np-station");
  if (stationEl && nowPlaying) {
    stationEl.textContent = nowPlaying.station_name;
  }
  // Update live badge
  const badge = panel?.querySelector("#radio-live-badge") as HTMLElement;
  if (badge) {
    badge.style.display = isPlaying ? "inline-flex" : "none";
  }
}

// ─── Station list renderer ───

/** Genre or country, bitrate and format: whatever the station tells. */
function stationFacts(s: RadioStation): string {
  return [
    escapeHtml(s.tags || s.country || ""),
    s.bitrate ? `<span class="gr-mono">${s.bitrate} kbps</span>` : "",
    escapeHtml(s.codec && s.codec !== "UNKNOWN" ? s.codec : ""),
  ].filter(Boolean).join(" · ");
}

function renderStationList(
  container: HTMLElement,
  stations: RadioStation[],
  header?: string,
  onBack?: () => void,
  showRemoveFav = false,
  showRemoveCustom = false,
) {
  container.innerHTML = `
    ${header ? `
      <div class="gr-section-head">
        <span class="gr-section-title">${header} <span class="gr-meta gr-mono">${stations.length}</span></span>
        ${onBack ? `<button class="gr-btn gr-btn--sm radio-back-btn">${t("Back")}</button>` : ""}
      </div>
    ` : ""}
    <div class="gr-list" style="max-height:50vh">
      ${stations.map((s, i) => `
        <div class="gr-row radio-station-row" data-idx="${i}" style="cursor:pointer">
          ${s.favicon ? `<img src="${escapeHtml(s.favicon)}" width="20" height="20" alt="" style="flex:none" onerror="this.style.visibility='hidden'" />` : `<span class="gr-icon" style="width:20px;height:20px;color:var(--gr-text-3)">${retroIcon("note")}</span>`}
          <span class="gr-grow">
            <span class="gr-row-title" style="display:block">${escapeHtml(s.name)}</span>
            <span class="gr-meta">${stationFacts(s)}</span>
          </span>
          <span class="gr-row-actions">
            <button class="gr-btn gr-btn--icon radio-play-btn" data-idx="${i}" aria-label="${t("Play")}" title="${t("Play")}"><span class="gr-icon">${retroIcon("play")}</span></button>
            ${showRemoveFav ? `<button class="gr-btn gr-btn--icon radio-unfav-btn" data-uuid="${escapeHtml(s.stationuuid)}" aria-label="${t("Remove from favorites")}" title="${t("Remove from favorites")}"><span class="gr-icon">${retroIcon("star")}</span></button>` : `<button class="gr-btn gr-btn--icon radio-fav-btn" data-idx="${i}" aria-label="${t("Add to favorites")}" title="${t("Add to favorites")}"><span class="gr-icon">${retroIcon("star-off")}</span></button>`}
            ${showRemoveCustom ? `<button class="gr-btn gr-btn--icon radio-del-custom" data-uuid="${escapeHtml(s.stationuuid)}" aria-label="${t("Delete station")}" title="${t("Delete station")}"><span class="gr-icon">${retroIcon("close")}</span></button>` : ""}
          </span>
        </div>
      `).join("")}
    </div>
  `;

  if (onBack) {
    container.querySelector(".radio-back-btn")?.addEventListener("click", onBack);
  }

  listKeys(container.querySelector<HTMLElement>(".gr-list")!, ".radio-station-row");
  container.querySelectorAll<HTMLElement>(".radio-station-row").forEach((row) => {
    row.addEventListener("click", () => void doPlay(stations[Number(row.dataset.idx)]!));
  });

  container.querySelectorAll(".radio-play-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const idx = parseInt((btn as HTMLElement).dataset.idx || "0");
      await doPlay(stations[idx]);
    });
  });

  container.querySelectorAll(".radio-fav-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const idx = parseInt((btn as HTMLElement).dataset.idx || "0");
      try {
        await radioAddFavorite(stations[idx]);
        (btn as HTMLElement).innerHTML = `<span class="gr-icon">${retroIcon("star")}</span>`;
        btn.classList.add("is-on");
        btn.setAttribute("aria-label", t("In favorites"));
      } catch (err) {
        logError(err, "radio.add_favorite");
        showRadioMessage(t("Could not add to favorites: {v}", { v: errorText(err) }), "error");
      }
    });
  });

  container.querySelectorAll(".radio-unfav-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const uuid = (btn as HTMLElement).dataset.uuid || "";
      await radioRemoveFavorite(uuid);
      renderFavorites();
    });
  });

  container.querySelectorAll(".radio-del-custom").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const uuid = (btn as HTMLElement).dataset.uuid || "";
      // Custom stations have uuid like "custom:id"
      const id = uuid.replace("custom:", "");
      await radioRemoveCustom(id);
      renderCustom();
    });
  });
}

// ─── Play/Stop ───

/** Counts stations asked for: a slow one must not play over a later pick. */
let asked = 0;

/** What the player and the window do as a station comes and goes. */
function onAirAs(station: RadioStation) {
  let mine = 0;
  const current = () => mine === asked;
  const nameIt = () => {
    nowPlaying = { title: "", station_name: station.name, station_uuid: station.stationuuid };
    setOnAir(true);
  };
  const deps: StreamDeps = {
    start: () => {
      // Also when the player comes back to an older entry: that one is on air now.
      mine = ++asked;
      return radioPlay(station);
    },
    onBack: () => { if (current()) nameIt(); },
    onLeft: () => {
      // Another station may be on air already: that one goes on.
      if (nowPlaying?.station_uuid === station.stationuuid && current()) void doStop();
    },
    onLost: (error) => {
      if (!current()) return;
      stopPlayer();
      void doStop();
      showStatus(t("{name} is off the air: {v}", { name: station.name, v: errorText(error) }));
    },
  };
  return { deps, current, nameIt };
}

setStationReviver(({ station, type }) => reviveRadioStream(onAirAs(station).deps, type));

async function doPlay(station: RadioStation) {
  const { deps, current, nameIt } = onAirAs(station);
  showRadioMessage(t("Connecting to {name}", { name: station.name }), "muted");
  try {
    const stream = await openRadioStream(deps);
    if (!current()) return;
    nameIt();
    if (stream.type) rememberStation(stream.url, { station, type: stream.type });
    playNow(webampRef, {
      metaData: { artist: station.name, title: t("Radio Stream") },
      url: stream.url,
      // Known not to have a length, so Webamp does not look for one.
      duration: 0,
    });
    await renderPlaying();
  } catch (e) {
    if (!current()) return;
    logError(e, "radio.play");
    setOnAir(false);
    showRadioMessage(t("Could not play {name}: {v}", { name: station.name, v: errorText(e) }), "error");
  }
}

function stopPlayer() {
  (webampRef as any)?.store?.dispatch({ type: "STOP" });
}

function setOnAir(on: boolean) {
  isPlaying = on;
  if (!on) nowPlaying = null;
  if (nowPlayingInterval) clearInterval(nowPlayingInterval);
  nowPlayingInterval = on
    ? setInterval(async () => {
        const np = await radioNowPlaying().catch(() => null);
        if (np && isPlaying) {
          const newSong = np.title !== nowPlaying?.title;
          nowPlaying = np;
          updateNowPlaying();
          if (newSong && visible && currentView === "playing") void renderPlaying();
        }
      }, 5000)
    : null;
  updateNowPlaying();
  if (visible && currentView === "playing") void renderPlaying();
}

/** One line under the list: the next message replaces it, not stacks. */
function showRadioMessage(text: string, tone: "muted" | "error"): void {
  const content = panel?.querySelector("#radio-content");
  if (!content) return;
  let line = content.querySelector<HTMLElement>(".radio-error");
  if (!line) {
    line = document.createElement("div");
    line.className = "radio-error";
    content.appendChild(line);
  }
  setTone(line, text, tone);
}

async function doStop() {
  setOnAir(false);
  await radioStop().catch(() => {});
}
