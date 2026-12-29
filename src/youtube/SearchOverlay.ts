import { openSheet } from "../phone/sheet";
import { chooseSavedPlaylist } from "../phone/queue";
import { showStatus } from "../features/autoplay/autoplay-status";
import { convertFileSrc } from "@tauri-apps/api/core";
import { playNext, playNow as playInQueue } from "../player/play-next";
import { trackNames } from "../player/track-names";
import { isExternalPlaylist } from "./external-import";
import { closesOnEscape, isFrontWindow } from "../lib/ui-utils";
import { listKeys } from "../lib/list-keys";
import { localAudioSrc } from "../lib/audio-src";
import {
  searchYoutube,
  extractAudio,
  extractAudioUrl,
  importPlaylist,
  isLinkUrl,
  downloadTrack,
  exportToMusic,
  DOWNLOADS_PLAYLIST,
  type YoutubeResult,
  type SearchSource,
  SEARCH_SOURCES,
  audiusStreamUrl,
} from "./youtube-service";
import { isMobile } from "../lib/platform";
import { addTrackToPlaylistByName } from "../playlists/PlaylistPanel";
import {
  listPlaylists,
  createPlaylist,
  addTrackToPlaylist,
} from "../lib/tauri-ipc";
import { track, trackError } from "../lib/analytics";
import { escapeHtml, formatDuration } from "../lib/ui-utils";
import type { getSkinColors } from "../lib/ui-utils";
import { retroPanel, mountPanel, dressPopup, setTone, errorText, showLoadError } from "../webamp/retro-ui";

/**
 * Colors for the search window, as the shared panel variables. Inside a skin
 * window they follow the skin's playlist colors; elsewhere (menus on the
 * page) the GOAMP panel defaults.
 */
function skinVars(): ReturnType<typeof getSkinColors> {
  return {
    bg: "var(--gr-face)",
    fg: "var(--gr-hi)",
    text: "var(--gr-text)",
    accent: "var(--gr-lcd)",
    textBg: "var(--gr-deep)",
  };
}
import { openUrl } from "@tauri-apps/plugin-opener";
import type Webamp from "webamp";
import { t } from "../i18n";
import { openNetworkSearch } from "../p2p/NetworkPanel";
import { askText } from "../webamp/ask";
import { retroIcon } from "../webamp/retro";

let overlay: HTMLElement | null = null;
let webampRef: Webamp | null = null;
let allResults: YoutubeResult[] = [];
let currentQuery = "";
let currentSource: SearchSource = "youtube";
/** Grows with every search, tab change and closing: an answer to an older one is dropped. */
let turn = 0;
/** The results are the tracks of a pasted link: all of them are here, and they can be queued together. */
let fromLink = false;
const FROM_LINK_KEY = "goamp_yt_from_link";
/** A track is being started: a double click must not start it twice. */
let starting = false;

function keepResults(items: YoutubeResult[], link: boolean) {
  allResults = items;
  fromLink = link;
  localStorage.setItem("goamp_yt_last_results", JSON.stringify(items));
  localStorage.setItem(FROM_LINK_KEY, link ? "1" : "0");
}
const PAGE_SIZE = 20;

export function initSearchOverlay(webamp: Webamp) {
  if (!webampRef) {
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      // The track menu first, then the window it belongs to.
      if (closeCtxMenu()) e.stopImmediatePropagation();
      else if (overlay && isFrontWindow(overlay) && !document.querySelector("#goamp-context-menu, .goamp-ask")) {
        e.stopImmediatePropagation();
        closeOverlay();
      }
    }, true);
  }
  webampRef = webamp;
}

export function toggleSearchOverlay() {
  if (overlay) {
    closeOverlay();
  } else {
    openOverlay();
  }
}

/**
 * Opens the search window (if it is not open) and, given a query, runs it at
 * once. Used by the welcome card so a query typed there lands in real search.
 */
export function openSearch(query?: string) {
  openOverlay();
  const q = query?.trim();
  if (!q) return;
  const input = document.getElementById("yt-search-input") as HTMLInputElement | null;
  if (input) input.value = q;
  void doSearch(q);
}

/** What to do with an empty window. */
function startHint(): string {
  return isMobile() ? t("Type a song or paste a link") : `${t("Press Enter to search")} \u2022 ${t("Esc to close")}`;
}

/** The search field's hint for the chosen source. */
function searchHint(): string {
  return t("Search {source} or paste a link", { source: SEARCH_SOURCES[currentSource] });
}

function openOverlay() {
  if (overlay) return;
  starting = false;

  const c = skinVars();

  const win = retroPanel({
    id: "yt-search-overlay",
    title: t("Search"),
    width: 460,
    onClose: () => closeOverlay(),
    closeId: "yt-search-close",
    closeLabel: t("Close search"),
    bodyClass: "gr-body--flush",
  });
  overlay = win.panel;
  closesOnEscape(overlay);
  // Restore last source
  const savedSource = localStorage.getItem("goamp_search_source") as SearchSource | null;
  if (savedSource && savedSource in SEARCH_SOURCES) {
    currentSource = savedSource;
  }

  win.body.innerHTML = `
    <div class="yt-search-container">
      <div class="yt-source-tabs" style="border-color:${c.fg}">
        ${(Object.keys(SEARCH_SOURCES) as SearchSource[]).map((id) => `<button type="button" class="yt-source-tab${currentSource === id ? " yt-source-active" : ""}" data-source="${id}" style="color:${currentSource === id ? c.accent : c.text}">${SEARCH_SOURCES[id]}</button>`).join("")}
      </div>
      <div class="yt-search-header" style="border-color:${c.fg}">
        <div class="yt-search-icon">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="${c.text}" stroke-width="2">
            <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
          </svg>
        </div>
        <input type="text" id="yt-search-input" placeholder="${escapeHtml(searchHint())}" autocomplete="off"
               enterkeyhint="search" style="background:${c.textBg};color:${c.text};border-color:${c.fg}" />
        ${isMobile() ? `<button type="button" id="yt-search-go" class="gr-btn">${t("Search")}</button>` : ""}
      </div>
      <div id="yt-search-results" class="yt-search-results"></div>
      <div id="yt-search-status" class="yt-search-status" style="color:${c.text};border-color:${c.fg}">
        ${startHint()}
      </div>
    </div>
  `;

  injectStyles(c);
  mountPanel(overlay);
  overlay.style.display = "flex";

  // Source tab handlers
  overlay.querySelectorAll(".yt-source-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const src = (tab as HTMLElement).dataset.source as SearchSource;
      if (src === currentSource) return;
      currentSource = src;
      localStorage.setItem("goamp_search_source", src);
      // Update tab styles
      overlay!.querySelectorAll(".yt-source-tab").forEach((t) => {
        const el = t as HTMLElement;
        const isActive = el.dataset.source === src;
        el.classList.toggle("yt-source-active", isActive);
        el.style.color = isActive ? c.accent : c.text;
      });
      // Update placeholder
      const inp = document.getElementById("yt-search-input") as HTMLInputElement;
      if (inp) inp.placeholder = searchHint();
      // Clear results on source switch
      turn++;
      allResults = [];
      const results = document.getElementById("yt-search-results");
      if (results) results.innerHTML = "";
      document.getElementById("yt-pagination")?.remove();
      const status = document.getElementById("yt-search-status");
      if (status) status.textContent = isMobile() ? startHint() : t("Press Enter to search");
    });
  });

  const input = document.getElementById("yt-search-input") as HTMLInputElement;

  // Restore last search query and results
  const lastQuery = localStorage.getItem("goamp_yt_last_query") || "";
  if (lastQuery) {
    input.value = lastQuery;
    currentQuery = lastQuery; // restore for pagination
    // Restore cached results
    const cachedResults = localStorage.getItem("goamp_yt_last_results");
    if (cachedResults) {
      try {
        const items: YoutubeResult[] = JSON.parse(cachedResults);
        const resultsContainer = document.getElementById("yt-search-results");
        const statusEl = document.getElementById("yt-search-status");
        if (resultsContainer && items.length > 0) {
          fromLink = localStorage.getItem(FROM_LINK_KEY) === "1";
          renderResults(items, resultsContainer);
          if (statusEl && !fromLink) statusEl.textContent = t("From your last search: {n}", { n: items.length });
        }
      } catch {}
    }
  }

  if (!lastQuery) showRecent();
  input.addEventListener("input", () => { if (!input.value.trim()) showRecent(); });

  input.focus();
  input.select();

  const go = () => {
    hideSuggestions();
    // The phone's keyboard would cover the results.
    if (isMobile()) input.blur();
    doSearch(input.value);
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  document.getElementById("yt-search-go")?.addEventListener("click", go);

}

function closeOverlay() {
  turn++;
  hideSuggestions();
  if (overlay) {
    overlay.classList.add("yt-closing");
    const closing = overlay;
    overlay = null;
    if (isMobile()) closing.style.display = "none";
    setTimeout(() => {
      // A skin window lives in a positioned wrapper of its own.
      if (closing.classList.contains("gr-skin")) closing.parentElement?.remove();
      else closing.remove();
    }, 150);
  }
}

function hideSuggestions() {
  document.getElementById("yt-suggestions")?.remove();
}

/** hh:mm-ish total for an album/set, e.g. "3h 28m" or "14m". */
function formatTotal(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.round((secs % 3600) / 60);
  return h ? t("{h} h {m} min", { h, m }) : t("{m} min", { m });
}

const RECENT_KEY = "goamp:recent-searches";
const RECENT_MAX = 8;

function recentSearches(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Kept on this computer only. Links are not searches to come back to. */
function rememberSearch(query: string) {
  if (/^https?:/i.test(query)) return;
  const rest = recentSearches().filter((x) => x.toLowerCase() !== query.toLowerCase());
  localStorage.setItem(RECENT_KEY, JSON.stringify([query, ...rest].slice(0, RECENT_MAX)));
}

/** With nothing typed the window offers what was looked for before. */
function showRecent() {
  const results = document.getElementById("yt-search-results");
  if (!results) return;
  turn++;
  document.getElementById("yt-pagination")?.remove();
  allResults = [];
  results.replaceChildren();
  setTone(document.getElementById("yt-search-status"), startHint());
  const recent = recentSearches();
  if (!recent.length) return;
  const box = document.createElement("div");
  box.id = "yt-recent";
  box.className = "gr-section";
  box.style.padding = "8px";
  const title = document.createElement("span");
  title.className = "gr-section-title";
  title.textContent = t("Recent searches");
  const chips = document.createElement("div");
  chips.className = "gr-chips";
  for (const q of recent) {
    const b = document.createElement("button");
    b.className = "gr-btn gr-btn--sm";
    b.textContent = q;
    b.addEventListener("click", () => {
      const input = document.getElementById("yt-search-input") as HTMLInputElement | null;
      if (input) input.value = q;
      void doSearch(q);
    });
    chips.appendChild(b);
  }
  const clear = document.createElement("button");
  clear.className = "gr-btn gr-btn--sm";
  clear.id = "yt-recent-clear";
  clear.textContent = t("Clear history");
  clear.style.alignSelf = "flex-start";
  clear.addEventListener("click", () => {
    localStorage.removeItem(RECENT_KEY);
    localStorage.removeItem("goamp_yt_last_query");
    localStorage.removeItem("goamp_yt_last_results");
    showRecent();
  });
  box.append(title, chips, clear);
  results.appendChild(box);
}

async function doSearch(query: string) {
  if (!query.trim()) return;
  currentQuery = query.trim();
  localStorage.setItem("goamp_yt_last_query", currentQuery);
  rememberSearch(currentQuery);

  const status = document.getElementById("yt-search-status");
  const results = document.getElementById("yt-search-results");
  if (!status || !results) return;

  // A pasted link loads that track, album or playlist from whatever site it is on.
  if (isExternalPlaylist(currentQuery)) {
    return doPlaylistLink(currentQuery, status, results);
  }
  if (isLinkUrl(currentQuery)) {
    return doImport(currentQuery, status, results);
  }

  setTone(status, "");
  status.innerHTML = `<span class="yt-loading">${t("Searching")}</span>`;
  results.innerHTML = "";
  allResults = [];
  const mine = ++turn;

  try {
    const items = await searchYoutube(currentQuery, PAGE_SIZE, currentSource);
    if (mine !== turn) return;
    keepResults(items, false);
    track("youtube_search", {
      results: items.length,
      source: currentSource,
    });
    showPage(results, 0, "none");
    if (!items.length && !isMobile()) offerNetwork(results, currentQuery);
  } catch (e) {
    if (mine !== turn) return;
    status.textContent = "";
    showLoadError(results, { what: t("Search failed"), error: e, context: "youtube_search", retry: () => void doSearch(query) });
  }
}

/** A Spotify, Yandex Music or VK link: its tracks become a GOAMP playlist. */
async function doPlaylistLink(url: string, status: HTMLElement, results: HTMLElement) {
  const { importByLink, importProgress } = await import("./import-link");
  // A second Enter must not take the window from the import it shows.
  if (importProgress() !== null) {
    showStatus(t("Another playlist is still being imported. Open this link when it is done"));
    return;
  }
  const mine = ++turn;
  setTone(status, "");
  results.innerHTML = "";
  allResults = [];
  document.getElementById("yt-pagination")?.remove();
  try {
    // Loaded here: the Playlists window is not needed for a search.
    const r = await importByLink(url, (text) => { if (mine === turn) setTone(status, text); }, () => mine === turn);
    if (mine !== turn) return;
    setTone(status, r.message, r.playlistId ? "ok" : "error");
    track("playlist_import", { source: "link" });
    if (!r.playlistId) return;
    const id = r.playlistId;
    const open = document.createElement("button");
    open.className = "gr-btn gr-btn--primary";
    open.style.margin = "8px";
    open.textContent = t("Open the playlist");
    open.addEventListener("click", async () => {
      const { showPlaylist } = await import("../playlists/PlaylistPanel");
      closeOverlay();
      await showPlaylist(id);
    });
    results.replaceChildren(open);
  } catch (e) {
    if (mine !== turn) return;
    status.textContent = "";
    showLoadError(results, { what: t("Could not open the link"), error: e, context: "playlist_link", retry: () => void doSearch(url) });
  }
}

async function doImport(url: string, status: HTMLElement, results: HTMLElement) {
  setTone(status, "");
  status.innerHTML = `<span class="yt-loading">${t("Loading link")}</span>`;
  results.innerHTML = "";
  allResults = [];
  const mine = ++turn;

  try {
    const items = await importPlaylist(url);
    if (mine !== turn) return;
    keepResults(items, true);
    track("playlist_import", { source: items[0]?.source ?? "unknown", tracks: items.length });
    showPage(results, 0, "none");
  } catch (e) {
    if (mine !== turn) return;
    status.textContent = "";
    showLoadError(results, { what: t("Could not open the link"), error: e, context: "playlist_import", retry: () => void doSearch(url) });
  }
}

/** Status line with track count + total duration, plus a "Queue all" action. */
function renderImportSummary(items: YoutubeResult[], status: HTMLElement) {
  const total = items.reduce((s, i) => s + (i.duration || 0), 0);
  status.textContent = `${t("Tracks: {n}", { n: items.length })} • ${formatTotal(total)} • `;

  const queueAllBtn = document.createElement("button");
  queueAllBtn.id = "yt-queue-all";
  queueAllBtn.className = "gr-btn gr-btn--sm";
  queueAllBtn.textContent = t("Queue all");
  queueAllBtn.addEventListener("click", () => queueAll(items, status));
  status.appendChild(queueAllBtn);
}

/**
 * Append every imported track to the Webamp queue. YouTube uses the lazy
 * goampaudio:// scheme (instant, streams on play); SoundCloud eager-extracts
 * each track (same path as a single-track add today).
 * ponytail: SC is sequential eager download — a lazy source-aware goampaudio
 * scheme would make SC albums instant too; follow-up.
 */
async function queueAll(items: YoutubeResult[], status: HTMLElement) {
  let failed = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    status.textContent = t("Adding to the queue: {i} of {n}", { i: i + 1, n: items.length });
    try {
      let url: string;
      if (item.source === "youtube") {
        url = convertFileSrc(item.id, "goampaudio"); // lazy — no download now
      } else {
        url = localAudioSrc(await extractForItem(item)); // eager cache file
      }
      webampRef?.appendTracks([
        { metaData: trackNames(item.channel, item.title), url, duration: item.duration },
      ]);
    } catch (e) {
      failed++;
      trackError(e, { action: "queue_all", video_id: item.id });
    }
  }
  const added = t("Added to the queue: {n}", { n: items.length - failed });
  if (failed) setTone(status, `${added}. ${t("Could not add: {n}", { n: failed })}`, "error");
  else setTone(status, added);
}

async function ensureResultsForPage(page: number): Promise<"ok" | "end" | "failed"> {
  const needed = (page + 1) * PAGE_SIZE;
  if (allResults.length >= needed) return "ok";
  const mine = turn;

  const status = document.getElementById("yt-search-status");
  if (status) status.innerHTML = `<span class="yt-loading">${t("Loading")}</span>`;

  try {
    const items = await searchYoutube(currentQuery, needed, currentSource);
    if (mine !== turn) return "failed";
    if (items.length <= allResults.length) return "end";
    keepResults(items, false);
    return "ok";
  } catch (e) {
    if (mine === turn) setTone(status, errorText(e), "error");
    trackError(e, { action: "youtube_load_page" });
    return "failed";
  }
}

function showPage(container: HTMLElement, page: number, direction: "left" | "right" | "none") {
  const status = document.getElementById("yt-search-status");
  const start = page * PAGE_SIZE;
  const pageItems = allResults.slice(start, start + PAGE_SIZE);
  const totalPages = Math.ceil(allResults.length / PAGE_SIZE);
  const hasMore = !fromLink && allResults.length >= (page + 1) * PAGE_SIZE; // might have next


  // Animate out old content
  if (direction !== "none") {
    const slideOut = direction === "right" ? "yt-page-out-left" : "yt-page-out-right";
    const slideIn = direction === "right" ? "yt-page-in-right" : "yt-page-in-left";
    container.classList.add(slideOut);
    setTimeout(() => {
      container.classList.remove(slideOut);
      renderPageContent(container, pageItems);
      container.classList.add(slideIn);
      setTimeout(() => container.classList.remove(slideIn), 200);
    }, 150);
  } else {
    renderPageContent(container, pageItems);
  }

  if (status) {
    const pageInfo = totalPages > 1 ? ` \u2022 ${t("Page {p} of {n}", { p: page + 1, n: `${totalPages}${hasMore ? "+" : ""}` })}` : "";
    status.textContent = allResults.length === 0
      ? t("Nothing found. Try other words")
      : `${t("Found: {n}", { n: allResults.length })}${pageInfo}`;
    if (fromLink && allResults.length) renderImportSummary(allResults, status);
  }

  // Update pagination controls
  updatePagination(container, page, hasMore);
}

function updatePagination(container: HTMLElement, page: number, hasMore: boolean) {
  document.getElementById("yt-pagination")?.remove();

  const totalLoaded = Math.ceil(allResults.length / PAGE_SIZE);
  if (totalLoaded <= 1 && !hasMore) return; // single page, no controls

  const c = skinVars();
  const nav = document.createElement("div");
  nav.id = "yt-pagination";
  nav.className = "yt-pagination";
  nav.style.borderColor = c.fg;

  // Prev button
  if (page > 0) {
    const prev = document.createElement("button");
    prev.className = "yt-page-btn";
    prev.style.color = c.accent;
    prev.textContent = "\u25c0";
    prev.addEventListener("click", () => {
      showPage(container, page - 1, "left");
    });
    nav.appendChild(prev);
  }

  // Page number buttons
  for (let i = 0; i < totalLoaded; i++) {
    const btn = document.createElement("button");
    btn.className = "yt-page-num" + (i === page ? " yt-page-num-active" : "");
    btn.style.color = i === page ? c.accent : c.text;
    btn.textContent = `${i + 1}`;
    if (i !== page) {
      btn.addEventListener("click", () => {
        const direction = i > page ? "right" : "left";
        showPage(container, i, direction);
      });
    }
    nav.appendChild(btn);
  }

  // Next button (loads more if needed)
  if (hasMore) {
    const next = document.createElement("button");
    next.className = "yt-page-btn";
    next.style.color = c.accent;
    next.textContent = "\u25b6";
    next.addEventListener("click", async () => {
      const got = await ensureResultsForPage(page + 1);
      if (got === "ok") showPage(container, page + 1, "right");
      else if (got === "end") setTone(document.getElementById("yt-search-status"), t("No more results"));
    });
    nav.appendChild(next);
  }

  // Insert pagination before the results container (after header)
  const header = container.closest(".yt-search-container")?.querySelector(".yt-search-header");
  if (header && header.parentElement) {
    header.parentElement.insertBefore(nav, container);
  }
}

function renderPageContent(container: HTMLElement, items: YoutubeResult[]) {
  container.innerHTML = "";
  const c = skinVars();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const row = document.createElement("div");
    row.className = "yt-result-row";
    row.style.animationDelay = `${i * 30}ms`;
    row.innerHTML = `
      <img class="yt-result-thumb" alt="" loading="lazy" />
      <div class="yt-result-info">
        <div class="yt-result-title" style="color:${c.text}">${escapeHtml(item.title)}</div>
        <div class="yt-result-meta" style="color:${c.accent}">${escapeHtml(item.channel)}</div>
      </div>
      <div class="yt-result-duration" style="color:${c.text}">${formatDuration(item.duration)}</div>
      <button class="gr-btn gr-btn--icon yt-row-add" title="${t("Add to queue")}" aria-label="${t("Add to queue")}"><span class="gr-icon">${retroIcon("plus")}</span></button>
      <button class="gr-btn gr-btn--icon yt-row-more" title="${t("More actions")}" aria-label="${t("More actions")}">\u22ef</button>
    `;
    row.tabIndex = 0;
    row.querySelector(".yt-row-add")!.addEventListener("click", (e) => {
      e.stopPropagation();
      void addToWebampQueue(item);
    });
    // The same menu the right button opens, where it can be seen.
    row.querySelector(".yt-row-more")!.addEventListener("click", (e) => {
      e.stopPropagation();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      showContextMenu({ clientX: r.left, clientY: r.bottom }, item);
    });
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target === row) void playYoutubeTrack(item, row);
    });

    // No picture: an empty frame, not the browser's broken-image mark.
    const thumb = row.querySelector("img")!;
    const blank = () => { thumb.style.visibility = "hidden"; };
    thumb.addEventListener("error", blank);
    // The address comes from the site behind a pasted link: never as markup.
    if (/^https?:\/\//i.test(item.thumbnail ?? "")) thumb.src = item.thumbnail;
    else blank();

    row.addEventListener("click", () => playYoutubeTrack(item, row));
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      showContextMenu(e, item);
    });
    container.appendChild(row);
  }
}

/** Compat wrapper for cached results restore */
function renderResults(items: YoutubeResult[], container: HTMLElement) {
  allResults = items;
  showPage(container, 0, "none");
}

/** Closes the track menu; false when it was not open. */
function closeCtxMenu(): boolean {
  const menu = document.getElementById("yt-ctx-menu");
  document.getElementById("yt-ctx-submenu")?.remove();
  document.removeEventListener("mousedown", onOutsideCtx);
  menu?.remove();
  return !!menu;
}

function onOutsideCtx(e: MouseEvent) {
  if (!(e.target as Element | null)?.closest?.("#yt-ctx-menu, #yt-ctx-submenu")) closeCtxMenu();
}

/** Keeps a popup on screen, measured after it is laid out. */
function keepOnScreen(el: HTMLElement, x: number, y: number) {
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`;
  el.style.top = `${Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`;
}

function showContextMenu(
  e: { clientX: number; clientY: number },
  item: YoutubeResult,
) {
  if (isMobile()) {
    openSheet(item.title, [
      { label: t("Play now"), icon: "play", run: () => void playNow(item) },
      { label: t("Play next"), icon: "note", run: () => void playNextItem(item) },
      { label: t("Add to queue"), icon: "plus", run: () => void addToWebampQueue(item) },
      { label: t("Add to playlist"), icon: "star", run: () => void chooseSavedPlaylist((id) => addToSavedPlaylist(item, id)) },
      { label: t("Download"), icon: "down", run: () => void saveToDisk(item) },
    ]);
    return;
  }
  // Remove existing context menu & submenu
  closeCtxMenu();

  const menu = document.createElement("div");
  menu.id = "yt-ctx-menu";
  menu.style.cssText = "position:fixed;z-index:20000;padding:4px 0;min-width:160px;";
  dressPopup(menu);

  // Play now
  const playRow = createMenuItem(t("Play now"), () => {
    closeCtxMenu();
    playNow(item);
  });
  menu.appendChild(playRow);

  // Right after the track that is playing
  const playNextRow = createMenuItem(t("Play next"), () => {
    closeCtxMenu();
    void playNextItem(item);
  });
  menu.appendChild(playNextRow);

  // Add to current (Webamp) playlist
  const addCurrentRow = createMenuItem(t("Add to queue"), () => {
    closeCtxMenu();
    addToWebampQueue(item);
  });
  menu.appendChild(addCurrentRow);

  if (item.source === "audius") {
    // Artists decide there whether a track may be downloaded; their page also
    // has the ways to support them.
    const pageRow = createMenuItem(t("Open on Audius"), () => {
      closeCtxMenu();
      void openUrl(item.webpage_url).catch((e) => trackError(e, { action: "open_audius" }));
    });
    if (item.webpage_url) menu.appendChild(pageRow);
  } else {
    // Download to the OS Downloads folder as a named audio file
    const downloadRow = createMenuItem(t("Download"), () => {
      closeCtxMenu();
      void saveToDisk(item);
    });
    menu.appendChild(downloadRow);
  }

  // Add to playlist → submenu with delayed close
  let submenuCloseTimer: ReturnType<typeof setTimeout> | null = null;

  const cancelSubmenuClose = () => {
    if (submenuCloseTimer) {
      clearTimeout(submenuCloseTimer);
      submenuCloseTimer = null;
    }
  };

  const scheduleSubmenuClose = () => {
    cancelSubmenuClose();
    submenuCloseTimer = setTimeout(() => {
      const sub = document.getElementById("yt-ctx-submenu");
      if (sub && !sub.matches(":hover")) sub.remove();
    }, 300);
  };

  const addToPlRow = createMenuItem(`${t("Add to playlist")} \u25b8`, () => {});
  addToPlRow.addEventListener("mouseenter", () => {
    cancelSubmenuClose();
    showPlaylistSubmenu(addToPlRow, item, cancelSubmenuClose, scheduleSubmenuClose);
  });
  addToPlRow.addEventListener("click", () => {
    void showPlaylistSubmenu(addToPlRow, item, cancelSubmenuClose, scheduleSubmenuClose);
  });
  addToPlRow.addEventListener("mouseleave", () => {
    scheduleSubmenuClose();
  });
  menu.appendChild(addToPlRow);

  document.body.appendChild(menu);
  keepOnScreen(menu, e.clientX, e.clientY);
  listKeys(menu, "[role=menuitem]");
  menu.tabIndex = -1;
  menu.focus({ preventScroll: true });
  document.addEventListener("mousedown", onOutsideCtx);
}

function createMenuItem(
  label: string,
  onClick: () => void
): HTMLDivElement {
  const row = document.createElement("div");
  row.setAttribute("role", "menuitem");
  row.textContent = label;
  row.style.cssText = `
    padding:4px 12px; cursor:pointer; color:var(--gr-text);
    white-space:nowrap;
  `;
  row.addEventListener("mouseenter", () => {
    row.style.background = "var(--gr-raised)";
  });
  row.addEventListener("mouseleave", () => {
    row.style.background = "none";
  });
  row.addEventListener("click", onClick);
  return row;
}

async function showPlaylistSubmenu(
  anchor: HTMLElement,
  item: YoutubeResult,
  cancelClose: () => void,
  scheduleClose: () => void,
) {
  document.getElementById("yt-ctx-submenu")?.remove();

  const sub = document.createElement("div");
  sub.id = "yt-ctx-submenu";

  const rect = anchor.getBoundingClientRect();
  sub.style.cssText = `
    position:fixed; z-index:20001; padding:4px 0;
    min-width:140px; max-height:200px; overflow-y:auto;
    scrollbar-width:thin;
  `;
  dressPopup(sub);

  // "New playlist..." option
  const newRow = createMenuItem(t("New playlist"), async () => {
    closeCtxMenu();
    const name = await askText(t("Playlist name"));
    if (!name) return;
    try {
      const pl = await createPlaylist(name);
      await addToSavedPlaylist(item, pl.id);
    } catch (e) {
      setTone(document.getElementById("yt-search-status"), errorText(e), "error");
      trackError(e, { action: "ctx_new_playlist" });
    }
  });
  sub.appendChild(newRow);

  // Separator
  const sep = document.createElement("div");
  sep.style.cssText = `height:1px;background:var(--gr-hi);margin:4px 8px`;
  sub.appendChild(sep);

  // Load playlists
  try {
    const playlists = await listPlaylists();
    if (playlists.length === 0) {
      const empty = document.createElement("div");
      empty.textContent = t("No playlists");
      empty.style.cssText = `padding:4px 10px;color:var(--gr-text-3)`;
      sub.appendChild(empty);
    } else {
      for (const pl of playlists) {
        const plRow = createMenuItem(`${pl.name} (${pl.track_count})`, async () => {
          closeCtxMenu();
          await addToSavedPlaylist(item, pl.id);
        });
        sub.appendChild(plRow);
      }
    }
  } catch {
    const err = document.createElement("div");
    err.textContent = t("Error loading playlists");
    err.style.cssText = `padding:4px 10px;color:var(--gr-text)`;
    sub.appendChild(err);
  }

  // The menu may have closed while the playlists were loading.
  if (!anchor.isConnected) return;
  document.body.appendChild(sub);
  listKeys(sub, "[role=menuitem]");
  if (document.activeElement === anchor) sub.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  // To the right of the row, or to the left when there is no room.
  const wide = rect.right + sub.offsetWidth > window.innerWidth;
  keepOnScreen(sub, wide ? rect.left - sub.offsetWidth : rect.right - 2, rect.top);

  // Keep submenu open when hovering, use shared timer
  sub.addEventListener("mouseenter", () => cancelClose());
  sub.addEventListener("mouseleave", () => scheduleClose());
}

async function addToSavedPlaylist(item: YoutubeResult, playlistId: string) {
  // The status line is looked up each time: a new search may have replaced it.
  const status = () => document.getElementById("yt-search-status");
  try {
    let sourceId = item.id;
    // YouTube plays by its id, Audius by its address. Other sites have to be downloaded first.
    if (item.source === "audius") {
      sourceId = audiusStreamUrl(item.id);
    } else if (item.source !== "youtube") {
      setDownloading(item);
      sourceId = await extractForItem(item);
    }
    await addTrackToPlaylist(playlistId, {
      ...trackNames(item.channel, item.title),
      duration: item.duration,
      source: item.source === "youtube" || item.source === "audius" ? item.source : "local",
      source_id: sourceId,
      genre: item.genre || "",
    });
    setTone(status(), t("Added to the playlist: {title}", { title: item.title }), "ok");
    track("youtube_add_to_saved_playlist", { source: item.source });
  } catch (e) {
    setTone(status(), errorText(e), "error");
    trackError(e, { action: "add_to_playlist", video_id: item.id });
  }
}

/** Download audio to a local cache file: by id for YouTube, by page for SoundCloud. */
async function extractForItem(item: YoutubeResult): Promise<string> {
  if (item.source === "youtube" || !item.webpage_url) {
    return extractAudio(item.id);
  }
  return extractAudioUrl(item.webpage_url);
}

/**
 * The address a result plays from. YouTube streams at once through
 * goampaudio:// and is cached meanwhile, Audius from its own address; other
 * sites are downloaded first.
 */
async function urlForItem(item: YoutubeResult): Promise<string> {
  if (item.source === "youtube") return convertFileSrc(item.id, "goampaudio");
  if (item.source === "audius") return audiusStreamUrl(item.id);
  setDownloading(item);
  return localAudioSrc(await extractForItem(item));
}

function setDownloading(item: YoutubeResult) {
  const status = document.getElementById("yt-search-status");
  if (status) status.innerHTML = `<span class="yt-loading">${t("Downloading")}</span> ${escapeHtml(item.title)}`;
}

function playNow(item: YoutubeResult) {
  const row = document.querySelector(".yt-result-row") ?? document.createElement("div");
  playYoutubeTrack(item, row as HTMLElement);
}

async function saveToDisk(item: YoutubeResult) {
  const status = document.getElementById("yt-search-status");
  if (status) status.innerHTML = `<span class="yt-loading">${t("Downloading")}</span> ${escapeHtml(item.title)}`;
  try {
    const path = await downloadTrack(item);
    const name = path.split(/[\\/]/).pop() ?? path;
    if (isMobile()) {
      // On the phone downloads stay in GOAMP's storage: list them in the
      // Downloads playlist and offer the shared Music folder on request.
      await addTrackToPlaylistByName(DOWNLOADS_PLAYLIST, {
        title: item.title,
        artist: item.channel,
        duration: item.duration,
        source: "local",
        source_id: path,
        genre: item.genre || "",
      });
      if (status) showSavedWithExport(status, name, path);
    } else if (status) {
      status.textContent = t("Saved to Downloads: {name}", { name });
    }
    track("track_download", { source: item.source });
  } catch (e) {
    setTone(status, errorText(e), "error");
    trackError(e, { action: "download_track", video_id: item.id });
  }
}

async function playNextItem(item: YoutubeResult) {
  const status = document.getElementById("yt-search-status");
  try {
    const url = await urlForItem(item);
    playNext(webampRef, { url, duration: item.duration, metaData: trackNames(item.channel, item.title) });
    if (status) status.textContent = t("Plays next: {title}", { title: item.title });
    track("youtube_play_next", { source: item.source });
  } catch (e) {
    setTone(status, errorText(e), "error");
    trackError(e, { action: "play_next", video_id: item.id });
  }
}

/** "Saved to Downloads" with an "Export to Music" button (phone only). */
function showSavedWithExport(status: HTMLElement, name: string, path: string) {
  status.textContent = `${t("Saved to Downloads: {name}", { name })} `;
  const btn = document.createElement("button");
  btn.className = "gr-btn yt-export-btn";
  btn.textContent = t("Export to Music");
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const where = await exportToMusic(path);
      status.textContent = t("Copied to {where}", { where });
      track("track_export_music", {});
    } catch (e) {
      setTone(status, t("Could not copy the track. {v}", { v: errorText(e) }), "error");
      trackError(e, { action: "export_to_music" });
    }
  });
  status.appendChild(btn);
}

async function addToWebampQueue(item: YoutubeResult) {
  const status = document.getElementById("yt-search-status");

  try {
    const url = await urlForItem(item);

    if (webampRef) {
      webampRef.appendTracks([
        {
          metaData: trackNames(item.channel, item.title),
          url,
          duration: item.duration,
        },
      ]);
    }

    if (status) status.textContent = t("Added to the queue: {title}", { title: item.title });

    track("youtube_add_to_playlist", { source: item.source });
  } catch (e) {
    setTone(status, errorText(e), "error");
    trackError(e, { action: "youtube_add", video_id: item.id });
  }
}

async function playYoutubeTrack(item: YoutubeResult, row: HTMLElement) {
  if (starting) return;
  starting = true;
  const status = document.getElementById("yt-search-status");
  row.classList.add("yt-downloading");

  try {
    const url = await urlForItem(item);

    // Next to what is playing: a search must not wipe the queue.
    playInQueue(webampRef, { url, duration: item.duration, metaData: trackNames(item.channel, item.title) });

    track("youtube_play", { source: item.source });

    closeOverlay();
  } catch (e) {
    starting = false;
    row.classList.remove("yt-downloading");
    setTone(status, errorText(e), "error");
    trackError(e, { action: "youtube_extract", video_id: item.id });
  }
}

function injectStyles(c: ReturnType<typeof getSkinColors>) {
  const existing = document.getElementById("yt-search-styles");
  if (existing) existing.remove(); // re-inject with new colors

  const style = document.createElement("style");
  style.id = "yt-search-styles";
  style.textContent = `
    @keyframes yt-slide-in {
      from { opacity: 0; transform: translateY(-10px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes yt-slide-out {
      from { opacity: 1; }
      to { opacity: 0; transform: scale(0.97); }
    }
    @keyframes yt-row-in {
      from { opacity: 0; transform: translateX(-8px); }
      to { opacity: 1; transform: translateX(0); }
    }
    @keyframes yt-pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.4; }
    }
    @keyframes yt-scanline {
      0% { background-position: 0 0; }
      100% { background-position: 0 4px; }
    }
    @keyframes yt-dots {
      0% { content: ""; }
      25% { content: "."; }
      50% { content: ".."; }
      75% { content: "..."; }
    }
    @keyframes yt-page-slide-in-right {
      from { opacity: 0; transform: translateX(30px); }
      to { opacity: 1; transform: translateX(0); }
    }
    @keyframes yt-page-slide-in-left {
      from { opacity: 0; transform: translateX(-30px); }
      to { opacity: 1; transform: translateX(0); }
    }
    @keyframes yt-page-slide-out-left {
      from { opacity: 1; transform: translateX(0); }
      to { opacity: 0; transform: translateX(-30px); }
    }
    @keyframes yt-page-slide-out-right {
      from { opacity: 1; transform: translateX(0); }
      to { opacity: 0; transform: translateX(30px); }
    }

    #yt-search-overlay.yt-closing {
      animation: yt-slide-out 0.15s ease-in forwards;
    }

    .yt-source-tabs {
      display: flex;
      border-bottom: 1px solid;
    }
    .yt-source-tab {
      flex: 1;
      background: none;
      border: 0;
      font-family: inherit;
      padding: 5px 8px;
      text-align: center;
      cursor: pointer;
      font-size: 10px;
      letter-spacing: 1px;
      text-transform: uppercase;
      transition: background 0.1s;
    }
    .yt-source-tab:hover { background: rgba(255,255,255,0.06); }
    .yt-source-tab.yt-source-active {
      font-weight: bold;
      border-bottom: 2px solid currentColor;
    }

    .yt-search-container {
      height: min(560px, 75vh);
      display: flex;
      flex-direction: column;
      color: var(--gr-text);
      font-size: 11px;
      min-height: 0;
    }
    .yt-search-container .yt-source-tabs,
    .yt-search-container .yt-search-header,
    .yt-search-container .yt-pagination,
    .yt-search-container .yt-search-status { border-color: var(--gr-hi); }

    .yt-search-header {
      display: flex;
      padding: 6px;
      gap: 4px;
      border-bottom: 1px solid;
      align-items: center;
    }
    .yt-search-icon {
      flex-shrink: 0;
      padding: 0 4px;
      display: flex;
      align-items: center;
    }
    #yt-search-input {
      flex: 1;
      border: 1px solid;
      padding: 4px 6px;
      font-family: inherit;
      font-size: 11px;
      outline: none;
    }
    #yt-search-input::placeholder {
      opacity: 0.5;
    }
    #yt-search-close {
      background: none;
      border: none;
      font-size: 16px;
      cursor: pointer;
      padding: 0 6px;
      line-height: 1;
    }
    #yt-search-close:hover { opacity: 0.7; }

    .yt-search-results {
      overflow-y: auto;
      flex: 1;
      scrollbar-width: thin;
      scrollbar-color: ${c.fg} ${c.textBg};
    }
    .yt-search-results::-webkit-scrollbar { width: 8px; }
    .yt-search-results::-webkit-scrollbar-track { background: ${c.textBg}; }
    .yt-search-results::-webkit-scrollbar-thumb { background: ${c.fg}; }

    .yt-result-row {
      display: flex;
      gap: 8px;
      padding: 4px 8px;
      cursor: pointer;
      align-items: center;
      animation: yt-row-in 0.2s ease-out both;
      border-bottom: 1px solid rgba(255,255,255,0.03);
      transition: background 0.1s;
    }
    .yt-result-row:hover {
      background: rgba(255,255,255,0.08);
    }
    .yt-result-row.yt-downloading {
      animation: yt-pulse 1s ease-in-out infinite;
    }
    .yt-result-thumb {
      width: 48px;
      height: 27px;
      object-fit: cover;
      flex-shrink: 0;
      border: 1px solid rgba(255,255,255,0.1);
      image-rendering: auto;
    }
    .yt-result-info {
      overflow: hidden;
      min-width: 0;
      flex: 1;
    }
    .yt-result-title {
      font-size: 11px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      letter-spacing: 0.3px;
    }
    .yt-result-meta {
      font-size: 11px;
      margin-top: 1px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .yt-result-duration {
      font-size: 10px;
      flex-shrink: 0;
      font-variant-numeric: tabular-nums;
    }

    .yt-search-results.yt-page-out-left {
      animation: yt-page-slide-out-left 0.15s ease-in forwards;
    }
    .yt-search-results.yt-page-out-right {
      animation: yt-page-slide-out-right 0.15s ease-in forwards;
    }
    .yt-search-results.yt-page-in-right {
      animation: yt-page-slide-in-right 0.2s ease-out;
    }
    .yt-search-results.yt-page-in-left {
      animation: yt-page-slide-in-left 0.2s ease-out;
    }

    .yt-pagination {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 4px 8px;
      gap: 4px;
      border-bottom: 1px solid;
    }
    .yt-page-btn, .yt-page-num { background: none; border: 0; font-family: inherit; }
    .yt-page-btn:focus-visible, .yt-page-num:focus-visible, .yt-source-tab:focus-visible, .yt-result-row:focus-visible {
      outline: 1px solid var(--gr-text-2); outline-offset: -1px;
    }
    .yt-page-btn {
      padding: 2px 8px;
      cursor: pointer;
      font-size: 11px;
    }
    .yt-page-btn:hover { background: rgba(255,255,255,0.08); }
    .yt-page-num {
      padding: 2px 6px;
      cursor: pointer;
      font-size: 10px;
      min-width: 16px;
      text-align: center;
    }
    .yt-page-num:hover { background: rgba(255,255,255,0.08); }
    .yt-page-num-active {
      cursor: default;
      font-weight: bold;
      border-bottom: 1px solid currentColor;
    }

    .yt-search-status {
      padding: 5px 8px;
      font-size: 10px;
      border-top: 1px solid;
      letter-spacing: 0.5px;
    }
    .yt-loading::after {
      content: "";
      animation: yt-dots 1.5s steps(4, end) infinite;
    }
  `;
  document.head.appendChild(style);
}


/** Other GOAMP users may have what the sites do not. */
function offerNetwork(results: HTMLElement, query: string): void {
  const [artist = "", title = ""] = query.includes(" - ") ? query.split(/ - (.*)/s) : ["", query];
  const btn = document.createElement("button");
  btn.className = "gr-btn";
  btn.textContent = t("Search the network");
  btn.addEventListener("click", () => openNetworkSearch({ artist, title }));
  results.append(btn);
}
