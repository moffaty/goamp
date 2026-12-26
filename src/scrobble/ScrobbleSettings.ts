import { openUrl } from "@tauri-apps/plugin-opener";
import { scrobble } from "../services/index";
import { setTone, errorText } from "../webamp/retro-ui";
import { t } from "../i18n";

/** How often to ask Last.fm whether the user has allowed GOAMP yet. */
export const LASTFM_POLL_MS = 3000;
/** Give up waiting after this long; Last.fm tokens expire after an hour. */
export const LASTFM_POLL_LIMIT_MS = 5 * 60 * 1000;

let root: HTMLElement | null = null;
/** Bumped to cancel a running Last.fm sign-in. */
let authRun = 0;
let waiting = false;

type Tone = "ok" | "error" | "muted" | "info";

/** Builds the Scrobbling tab of Settings into `el`; returns its on-show refresh. */
export function mountScrobbleSettings(el: HTMLElement): () => void {
  root = el;
  authRun++;
  el.innerHTML = `
    <div id="scrobble-queue-bar" class="gr-lcd gr-section-head">
      <span id="scrobble-queue-text"></span>
      <button id="scrobble-flush-btn" class="gr-btn gr-btn--sm" style="display:none">${t("Send now")}</button>
    </div>

    <section class="gr-section">
      <div class="gr-section-head">
        <span class="gr-section-title">${t("ListenBrainz")}</span>
        <span id="lb-status-badge" class="gr-meta"></span>
      </div>
      <label class="gr-label" for="lb-token">${t("User token")}</label>
      <div class="gr-row-inline">
        <input id="lb-token" class="gr-input" type="text" placeholder="${t("User token")}" />
        <button id="lb-save" class="gr-btn gr-btn--primary">${t("Connect")}</button>
        <button id="lb-logout" class="gr-btn" style="display:none">${t("Disconnect")}</button>
      </div>
      <div id="lb-msg" class="gr-msg"></div>
      <span class="gr-hint">${t("Free. Find your token at listenbrainz.org/settings")}</span>
    </section>

    <section class="gr-section">
      <div class="gr-section-head">
        <span class="gr-section-title">${t("Last.fm")}</span>
        <span id="lastfm-status-badge" class="gr-meta"></span>
      </div>
      <div class="gr-row-inline">
        <button id="lastfm-connect" class="gr-btn gr-btn--primary gr-grow">${t("Connect Last.fm")}</button>
        <button id="lastfm-cancel" class="gr-btn" style="display:none">${t("Cancel")}</button>
        <button id="lastfm-logout" class="gr-btn" style="display:none">${t("Disconnect")}</button>
      </div>
      <div id="lastfm-msg" class="gr-msg"></div>
      <details id="lastfm-own-key" class="gr-details">
        <summary>${t("Use your own API key")}</summary>
        <div class="gr-section">
          <label class="gr-label" for="scrobble-api-key">${t("API key")}</label>
          <input id="scrobble-api-key" class="gr-input" type="text" placeholder="${t("API key")}" />
          <label class="gr-label" for="scrobble-secret">${t("Shared secret")}</label>
          <input id="scrobble-secret" class="gr-input" type="password" placeholder="${t("Shared secret")}" />
          <button id="scrobble-save-keys" class="gr-btn">${t("Save keys")}</button>
          <span class="gr-hint">${t("Creating a key at last.fm/api/account/create needs a Last.fm Pro subscription")}</span>
        </div>
      </details>
    </section>


    <span class="gr-hint">${t("A track is scrobbled once half of it or 4 minutes have played. Failed scrobbles wait in the queue and retry")}</span>
  `;

  on("#scrobble-flush-btn", async (btn) => {
    btn.textContent = t("Sending");
    try {
      const count = await scrobble.flushQueue();
      btn.textContent = count > 0 ? t("Sent: {n}", { n: count }) : t("Nothing to send");
      setTimeout(() => refreshAllStatus(), 1000);
    } catch (e) {
      btn.textContent = t("Error");
      console.error("[GOAMP] Flush failed:", e);
    }
  });

  on("#lastfm-connect", () => connectLastfm());
  on("#lastfm-cancel", () => {
    authRun++;
    showAuthWaiting(false);
    setMsg("lastfm-msg", t("Cancelled"), "muted");
  });
  on("#lastfm-logout", async () => {
    try {
      await scrobble.lastfmLogout();
      localStorage.removeItem("goamp_lastfm_enabled");
      setMsg("lastfm-msg", t("Disconnected"), "muted");
    } catch (e) {
      setMsg("lastfm-msg", t("Could not disconnect: {v}", { v: errorText(e) }), "error");
    }
    refreshAllStatus();
  });

  on("#scrobble-save-keys", async () => {
    const apiKey = inputValue("#scrobble-api-key");
    const secret = inputValue("#scrobble-secret");
    if (!apiKey || !secret) return;
    try {
      await scrobble.lastfmSaveSettings(apiKey, secret);
      setMsg("lastfm-msg", t("Keys saved. Connect to sign in with them"), "ok");
    } catch (e) {
      setMsg("lastfm-msg", t("Error: {v}", { v: errorText(e) }), "error");
    }
    refreshAllStatus();
  });

  on("#lb-save", async (btn) => {
    const token = inputValue("#lb-token");
    if (!token) return;
    btn.textContent = t("Connecting");
    try {
      const username = await scrobble.listenbrainzSaveToken(token);
      setMsg("lb-msg", t("Connected as {username}", { username }), "ok");
      localStorage.setItem("goamp_lb_enabled", "1");
      refreshAllStatus();
    } catch (e) {
      setMsg("lb-msg", t("Error: {v}", { v: errorText(e) }), "error");
    }
    btn.textContent = t("Connect");
  });

  on("#lb-logout", async () => {
    await scrobble.listenbrainzLogout();
    localStorage.removeItem("goamp_lb_enabled");
    setMsg("lb-msg", t("Disconnected"), "muted");
    refreshAllStatus();
  });

  return () => void refreshAllStatus();
}

/**
 * The Last.fm desktop flow: get a token, open the page where the user allows
 * GOAMP, then poll until Last.fm hands out a session for it.
 */
async function connectLastfm() {
  const run = ++authRun;
  let token: string;
  try {
    const start = await scrobble.lastfmBeginAuth();
    token = start.token;
    await openUrl(start.url);
  } catch (e) {
    setMsg("lastfm-msg", t("Could not reach Last.fm: {v}", { v: errorText(e) }), "error");
    return;
  }
  if (run !== authRun) return;
  showAuthWaiting(true);
  setMsg("lastfm-msg", t("Allow GOAMP on the Last.fm page that just opened"), "info");

  const deadline = Date.now() + LASTFM_POLL_LIMIT_MS;
  while (run === authRun) {
    await new Promise((resolve) => setTimeout(resolve, LASTFM_POLL_MS));
    if (run !== authRun) return;
    try {
      const session = await scrobble.lastfmFinishAuth(token);
      if (run !== authRun) return;
      if (session) {
        authRun++;
        localStorage.setItem("goamp_lastfm_enabled", "1");
        showAuthWaiting(false);
        setMsg("lastfm-msg", t("Connected as {name}", { name: session.name }), "ok");
        refreshAllStatus();
        return;
      }
    } catch (e) {
      if (run !== authRun) return;
      authRun++;
      showAuthWaiting(false);
      setMsg("lastfm-msg", t("Sign-in failed: {v}", { v: errorText(e) }), "error");
      return;
    }
    if (Date.now() >= deadline) {
      authRun++;
      showAuthWaiting(false);
      setMsg("lastfm-msg", t("Timed out waiting for Last.fm. Connect again to retry"), "muted");
      return;
    }
  }
}

function showAuthWaiting(on: boolean) {
  waiting = on;
  const connect = root?.querySelector<HTMLButtonElement>("#lastfm-connect");
  const cancel = root?.querySelector<HTMLButtonElement>("#lastfm-cancel");
  if (connect) {
    connect.disabled = waiting;
    connect.textContent = waiting ? t("Waiting for Last.fm") : t("Connect Last.fm");
  }
  if (cancel) cancel.style.display = waiting ? "inline-flex" : "none";
}

function on(selector: string, handler: (el: HTMLButtonElement) => void) {
  const el = root?.querySelector<HTMLButtonElement>(selector);
  el?.addEventListener("click", () => handler(el));
}

function inputValue(selector: string): string {
  return root?.querySelector<HTMLInputElement>(selector)?.value.trim() ?? "";
}

function setMsg(id: string, text: string, tone: Tone) {
  setTone(root?.querySelector(`#${id}`), text, tone);
}

async function refreshLastfm() {
  const badge = root?.querySelector<HTMLSpanElement>("#lastfm-status-badge");
  const connect = root?.querySelector<HTMLButtonElement>("#lastfm-connect");
  const logout = root?.querySelector<HTMLButtonElement>("#lastfm-logout");
  try {
    const setup = await scrobble.lastfmSetup();
    const connected = setup.user !== null;
    if (badge) setTone(badge, connected ? setup.user || t("Connected") : t("Not connected"), connected ? "ok" : "muted");
    if (logout) logout.style.display = connected ? "inline-flex" : "none";
    const canConnect = setup.builtin_key || setup.custom_key;
    if (connect) {
      connect.style.display = connected ? "none" : "inline-flex";
      if (!waiting) connect.disabled = !canConnect;
    }
    if (!connected && !canConnect) {
      setMsg("lastfm-msg", t("Last.fm needs your own API key. ListenBrainz above works for free"), "muted");
    }
  } catch {
    if (badge) setTone(badge, t("Unavailable"), "muted");
  }
}

async function refreshAllStatus() {
  await refreshLastfm();

  try {
    const username = await scrobble.listenbrainzGetStatus();
    const badge = root?.querySelector<HTMLSpanElement>("#lb-status-badge");
    const logoutBtn = root?.querySelector<HTMLButtonElement>("#lb-logout");
    if (badge) setTone(badge, username || t("Not connected"), username ? "ok" : "muted");
    if (logoutBtn) logoutBtn.style.display = username ? "inline-flex" : "none";
  } catch {
    // backend unavailable: leave the badge as it was
  }

  try {
    const status = await scrobble.getStatus();
    const text = root?.querySelector<HTMLSpanElement>("#scrobble-queue-text");
    const flushBtn = root?.querySelector<HTMLButtonElement>("#scrobble-flush-btn");
    if (text) {
      if (status.queue_count > 0) {
        text.textContent = t("Waiting to send: {n}", { n: status.queue_count });
        if (flushBtn) {
          flushBtn.style.display = "inline-flex";
          flushBtn.textContent = t("Send now");
        }
      } else {
        text.textContent = t("Queue empty");
        if (flushBtn) flushBtn.style.display = "none";
      }
    }
  } catch {
    // backend unavailable: leave the queue line as it was
  }
}
