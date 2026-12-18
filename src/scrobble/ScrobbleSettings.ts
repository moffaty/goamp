import { openUrl } from "@tauri-apps/plugin-opener";
import { scrobble } from "../services/index";
import { wireDismiss } from "../lib/ui-utils";
import { retroPanel, setTone, errorText } from "../webamp/retro-ui";

let panel: HTMLDivElement | null = null;
let visible = false;

export function initScrobbleSettings() {
  // Panel created on first toggle
}

export function toggleScrobbleSettings() {
  if (!panel) createPanel();
  if (!panel) return;
  visible = !visible;
  panel.style.display = visible ? "flex" : "none";
  if (visible) refreshAllStatus();
}

function createPanel() {
  const win = retroPanel({
    id: "scrobble-settings-overlay",
    title: "Scrobbling",
    width: 400,
    onClose: () => toggleScrobbleSettings(),
    closeId: "scrobble-close",
    closeLabel: "Close Scrobbling Settings",
  });
  panel = win.panel;

  win.body.innerHTML = `
    <div id="scrobble-queue-bar" class="gr-lcd gr-section-head">
      <span id="scrobble-queue-text"></span>
      <button id="scrobble-flush-btn" class="gr-btn gr-btn--sm" style="display:none">Send now</button>
    </div>

    <section class="gr-section">
      <div class="gr-section-head">
        <span class="gr-section-title">Last.fm</span>
        <span id="lastfm-status-badge" class="gr-meta"></span>
      </div>
      <label class="gr-label" for="scrobble-api-key">API key</label>
      <input id="scrobble-api-key" class="gr-input" type="text" placeholder="API key" />
      <label class="gr-label" for="scrobble-secret">Shared secret</label>
      <input id="scrobble-secret" class="gr-input" type="password" placeholder="Shared secret" />
      <div class="gr-row-inline">
        <button id="scrobble-save-keys" class="gr-btn gr-grow">Save keys</button>
        <button id="scrobble-auth" class="gr-btn gr-btn--primary gr-grow">Authorize</button>
      </div>
      <div id="scrobble-auth-flow" class="gr-section" style="display:none">
        <span class="gr-label">Paste the token from the Last.fm page</span>
        <div class="gr-row-inline">
          <input id="scrobble-token" class="gr-input" type="text" placeholder="Token" />
          <button id="scrobble-confirm" class="gr-btn gr-btn--primary">Confirm</button>
        </div>
      </div>
      <div id="lastfm-msg" class="gr-msg"></div>
      <span class="gr-hint">Create a key at last.fm/api/account/create</span>
    </section>

    <section class="gr-section">
      <div class="gr-section-head">
        <span class="gr-section-title">ListenBrainz</span>
        <span id="lb-status-badge" class="gr-meta"></span>
      </div>
      <label class="gr-label" for="lb-token">User token</label>
      <div class="gr-row-inline">
        <input id="lb-token" class="gr-input" type="text" placeholder="User token" />
        <button id="lb-save" class="gr-btn gr-btn--primary">Connect</button>
        <button id="lb-logout" class="gr-btn" style="display:none">Disconnect</button>
      </div>
      <div id="lb-msg" class="gr-msg"></div>
      <span class="gr-hint">Find your token at listenbrainz.org/settings</span>
    </section>

    <span class="gr-hint">A track is scrobbled once half of it or 4 minutes have played. Failed scrobbles wait in the queue and retry</span>
  `;

  document.body.appendChild(panel);

  wireDismiss(panel, () => { if (visible) toggleScrobbleSettings(); });

  // ─── Queue flush ───
  panel.querySelector("#scrobble-flush-btn")!.addEventListener("click", async () => {
    const btn = panel?.querySelector("#scrobble-flush-btn") as HTMLButtonElement | null;
    if (btn) btn.textContent = "Sending";
    try {
      const count = await scrobble.flushQueue();
      if (btn) btn.textContent = count > 0 ? `Sent ${count}` : "Nothing to send";
      setTimeout(() => refreshAllStatus(), 1000);
    } catch (e) {
      if (btn) btn.textContent = "Error";
      console.error("[GOAMP] Flush failed:", e);
    }
  });

  // ─── Last.fm: Save keys ───
  panel.querySelector("#scrobble-save-keys")!.addEventListener("click", async () => {
    const apiKey = (panel?.querySelector("#scrobble-api-key") as HTMLInputElement | null)?.value.trim() ?? "";
    const secret = (panel?.querySelector("#scrobble-secret") as HTMLInputElement | null)?.value.trim() ?? "";
    if (!apiKey || !secret) return;
    try {
      await scrobble.lastfmSaveSettings(apiKey, secret);
      setMsg("lastfm-msg", "Keys saved", "ok");
    } catch (e) {
      setMsg("lastfm-msg", `Error: ${errorText(e)}`, "error");
    }
  });

  // ─── Last.fm: Authorize ───
  panel.querySelector("#scrobble-auth")!.addEventListener("click", async () => {
    try {
      const url = await scrobble.lastfmGetAuthUrl();
      openUrl(url);
      const authFlow = panel?.querySelector<HTMLDivElement>("#scrobble-auth-flow");
      if (authFlow) authFlow.style.display = "block";
      setMsg("lastfm-msg", "Authorize in the browser, then paste the token below", "info");
    } catch (e) {
      setMsg("lastfm-msg", `Error: ${errorText(e)}`, "error");
    }
  });

  // ─── Last.fm: Confirm token ───
  panel.querySelector("#scrobble-confirm")!.addEventListener("click", async () => {
    const token = (panel?.querySelector("#scrobble-token") as HTMLInputElement | null)?.value.trim() ?? "";
    if (!token) return;
    try {
      const session = await scrobble.lastfmAuth(token);
      setMsg("lastfm-msg", `Signed in as ${session.name}`, "ok");
      const authFlow = panel?.querySelector<HTMLDivElement>("#scrobble-auth-flow");
      if (authFlow) authFlow.style.display = "none";
      localStorage.setItem("goamp_lastfm_enabled", "1");
      refreshAllStatus();
    } catch (e) {
      setMsg("lastfm-msg", `Sign-in failed: ${errorText(e)}`, "error");
    }
  });

  // ─── ListenBrainz: Save token ───
  panel.querySelector("#lb-save")!.addEventListener("click", async () => {
    const token = (panel?.querySelector("#lb-token") as HTMLInputElement | null)?.value.trim() ?? "";
    if (!token) return;
    const btn = panel?.querySelector("#lb-save") as HTMLButtonElement | null;
    if (btn) btn.textContent = "Connecting";
    try {
      const username = await scrobble.listenbrainzSaveToken(token);
      setMsg("lb-msg", `Connected as ${username}`, "ok");
      localStorage.setItem("goamp_lb_enabled", "1");
      if (btn) btn.textContent = "Connect";
      refreshAllStatus();
    } catch (e) {
      setMsg("lb-msg", `Error: ${errorText(e)}`, "error");
      if (btn) btn.textContent = "Connect";
    }
  });

  // ─── ListenBrainz: Logout ───
  panel.querySelector("#lb-logout")!.addEventListener("click", async () => {
    await scrobble.listenbrainzLogout();
    localStorage.removeItem("goamp_lb_enabled");
    setMsg("lb-msg", "Disconnected", "muted");
    refreshAllStatus();
  });
}

function setMsg(id: string, text: string, tone: "ok" | "error" | "muted" | "info") {
  setTone(panel?.querySelector(`#${id}`), text, tone);
}

async function refreshAllStatus() {
  // Last.fm status
  try {
    const sessionKey = await scrobble.lastfmGetStatus();
    const badge = panel?.querySelector("#lastfm-status-badge") as HTMLSpanElement;
    if (badge) {
      if (sessionKey) {
        setTone(badge, "Connected", "ok");
      } else {
        setTone(badge, "Not connected", "muted");
      }
    }
  } catch {
    // ignore
  }

  // ListenBrainz status
  try {
    const username = await scrobble.listenbrainzGetStatus();
    const badge = panel?.querySelector("#lb-status-badge") as HTMLSpanElement;
    const logoutBtn = panel?.querySelector("#lb-logout") as HTMLButtonElement;
    if (badge) {
      if (username) {
        setTone(badge, username, "ok");
        if (logoutBtn) logoutBtn.style.display = "inline-flex";
      } else {
        setTone(badge, "Not connected", "muted");
        if (logoutBtn) logoutBtn.style.display = "none";
      }
    }
  } catch {
    // ignore
  }

  // Queue status
  try {
    const status = await scrobble.getStatus();
    const text = panel?.querySelector("#scrobble-queue-text") as HTMLSpanElement;
    const flushBtn = panel?.querySelector("#scrobble-flush-btn") as HTMLButtonElement;
    if (text) {
      if (status.queue_count > 0) {
        text.textContent = `${status.queue_count} ${status.queue_count === 1 ? "scrobble" : "scrobbles"} waiting`;
        if (flushBtn) {
          flushBtn.style.display = "inline-flex";
          flushBtn.textContent = "Send now";
        }
      } else {
        text.textContent = "Queue empty";
        if (flushBtn) flushBtn.style.display = "none";
      }
    }
  } catch {
    // ignore
  }
}
