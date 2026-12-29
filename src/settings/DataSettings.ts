// The Data tab of Settings: everything that leaves this computer, and the
// error log, in one place.
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { isDiscordEnabled, setDiscordEnabled, discordAvailable } from "../media/discord-presence";
import { flushLog } from "../lib/event-log";
import { isAnalyticsEnabled, setAnalyticsEnabled } from "../lib/analytics";
import { askTasteSharing, getTasteSharing, setTasteSharing } from "../recommendations/taste-sharing";
import { askInternet, askOnPlay, askShare, choose, getChoices, mayAsk, type Choices, type Share } from "../p2p/choices";
import { refreshSharedPanel, sharedList, toggleSharedPanel } from "../p2p/SharedPanel";
import { askYes } from "../webamp/ask";
import { setTone, errorText } from "../webamp/retro-ui";
import { isMobile } from "../lib/platform";
import { t } from "../i18n";

export function mountDataSettings(root: HTMLElement): () => void {
  root.innerHTML = `
    <section class="gr-section">
      <label class="gr-row gr-check" data-desktop>
        <input id="if-internet" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Search the network over the internet (P2P)")}</span>
          <span class="gr-hint">${t("Finds tracks at other GOAMP users when YouTube does not have them. They see your IP address and what you look for")}</span>
        </span>
      </label>
      <div class="gr-row-inline" data-desktop style="gap:8px">
        <label for="if-share" class="gr-label" style="white-space:nowrap">${t("Share my tracks")}</label>
        <select id="if-share" class="gr-select" style="width:176px;flex:none">
          <option value="none">${t("With nobody")}</option>
          <option value="lan">${t("On the local network")}</option>
          <option value="all">${t("With everybody")}</option>
        </select>
        <button id="if-shared" type="button" class="gr-btn gr-btn--sm">${t("What is shared")}</button>
      </div>
      <label class="gr-row-inline" data-desktop style="gap:8px">
        <span class="gr-label" style="white-space:nowrap">${t("Upload speed, Mbit/s")}</span>
        <input id="if-upload" class="gr-input" type="number" min="1" max="10000" step="1" inputmode="numeric" placeholder="${t("no limit")}" style="width:96px;flex:none" />
      </label>
      <span class="gr-hint" data-desktop>${t("For the internet only, all users together. Empty is no limit. The local network has none")}</span>
      <label class="gr-row gr-check" data-desktop>
        <input id="if-onplay" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Search the network while playing")}</span>
          <span class="gr-hint">${t("A second source for tracks from YouTube. Other users see each one you play")}</span>
        </span>
      </label>
      <label class="gr-row gr-check" data-desktop>
        <input id="if-taste" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Share my taste (P2P)")}</span>
          <span class="gr-hint">${t("Sends your liked and most played tracks to GOAMP users on your local network for shared charts and recommendations")}</span>
        </span>
      </label>
      <span class="gr-hint" data-desktop>${t("While all of this is off, GOAMP does not look for other users or answer them")}</span>
      <label class="gr-row gr-check">
        <input id="if-stats" type="checkbox" ${isAnalyticsEnabled() ? "checked" : ""} />
        <span class="gr-check-text">
          <span>${t("Send usage statistics")}</span>
          <span class="gr-hint">${t("Which features are used and which errors happen. Never what you play or search for")}</span>
        </span>
      </label>
    </section>
    <span id="if-share-msg" class="gr-msg" role="status"></span>
    <section class="gr-section" data-desktop>
      <label class="gr-row gr-check">
        <input id="if-remote" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Control from a phone")}</span>
          <span class="gr-hint">${t("GOAMP on a phone in the same network finds this computer. You allow each phone once. It can only press the player's buttons and see the queue")}</span>
        </span>
      </label>
      <span id="if-remote-msg" class="gr-msg" role="status"></span>
      <div id="if-remote-phones"></div>
    </section>
    <section class="gr-section" data-desktop>
      <label class="gr-check">
        <input id="if-discord" type="checkbox" ${isDiscordEnabled() ? "checked" : ""} />
        <span class="gr-check-text">${t("Show what I listen to in Discord")}</span>
      </label>
      <span id="if-discord-hint" class="gr-hint">${t("Discord must be running on this computer")}</span>
    </section>
    <section class="gr-section">
      <div class="gr-row-inline">
        <button id="if-cache" class="gr-btn">${t("Clear downloaded sound")}</button>
        <span id="if-cache-msg" class="gr-msg gr-grow" role="status"></span>
      </div>
      <span class="gr-hint">${t("Tracks played from the internet are kept to start faster, up to 5 GB. Your own files are not touched")}</span>
    </section>
    <section class="gr-section" data-desktop>
      <div class="gr-row-inline">
        <button id="if-log" class="gr-btn">${t("Open the error log")}</button>
        <span id="if-log-msg" class="gr-msg gr-grow"></span>
      </div>
      <span class="gr-hint">${t("Errors are written to a file on this computer. Attach it when you report a problem")}</span>
    </section>
  `;

  // A phone has no P2P node, no Discord, no file manager to show the log in,
  // and is not the computer to be controlled.
  const phone = isMobile();
  if (phone) root.querySelectorAll<HTMLElement>("[data-desktop]").forEach((e) => { e.style.display = "none"; });

  const notSaved = (e: unknown) =>
    setTone(root.querySelector("#if-share-msg"), t("Could not save the setting. {v}", { v: errorText(e) }), "error");
  const drawP2P = mountP2P(root, notSaved);

  const taste = root.querySelector<HTMLInputElement>("#if-taste")!;
  taste.addEventListener("change", async () => {
    if (taste.checked) {
      taste.checked = false;
      if (!(await askTasteSharing())) return;
      taste.checked = true;
    }
    const on = taste.checked;
    setTasteSharing(on).catch((e) => { taste.checked = !on; notSaved(e); });
  });
  const stats = root.querySelector<HTMLInputElement>("#if-stats")!;
  stats.addEventListener("change", () => setAnalyticsEnabled(stats.checked));

  const discord = root.querySelector<HTMLInputElement>("#if-discord")!;
  discord.addEventListener("change", () => setDiscordEnabled(discord.checked));
  void discordAvailable().then((ok) => {
    if (ok) return;
    discord.disabled = true;
    discord.checked = false;
    root.querySelector("#if-discord-hint")!.textContent = t("Not available in this build");
  });
  root.querySelector("#if-log")?.addEventListener("click", async () => {
    flushLog();
    try {
      await revealItemInDir(await invoke<string>("log_folder"));
    } catch (e) {
      setTone(root.querySelector("#if-log-msg"), errorText(e), "error");
    }
  });

  const drawRemote = mountPhones(root);

  const cacheMsg = root.querySelector<HTMLElement>("#if-cache-msg");
  const showCache = (command: "audio_cache_size" | "audio_cache_clear") =>
    invoke<number>(command)
      .then((bytes) => setTone(cacheMsg, t("Takes {n} MB", { n: Math.round(bytes / 1024 / 1024) })))
      .catch((e) => setTone(cacheMsg, errorText(e), "error"));
  root.querySelector("#if-cache")?.addEventListener("click", () => void showCache("audio_cache_clear"));

  return () => {
    void showCache("audio_cache_size");
    if (!phone) void drawRemote();
    if (!phone) void drawP2P();
    getTasteSharing().then((v) => { taste.checked = v; }).catch(() => {});
  };
}

/** The network of GOAMP users: each choice is asked about before it is made. */
function mountP2P(root: HTMLElement, notSaved: (e: unknown) => void): () => Promise<void> {
  const internet = root.querySelector<HTMLInputElement>("#if-internet")!;
  const share = root.querySelector<HTMLSelectElement>("#if-share")!;
  const upload = root.querySelector<HTMLInputElement>("#if-upload")!;
  const onPlay = root.querySelector<HTMLInputElement>("#if-onplay")!;
  let now: Choices = { internet: false, share: "none", upload: 5, on_play: false };
  const draw = (c: Choices) => {
    now = c;
    internet.checked = c.internet;
    share.value = c.share;
    // Not while it is being typed.
    if (document.activeElement !== upload) upload.value = c.upload ? String(c.upload) : "";
    onPlay.checked = c.on_play;
    onPlay.disabled = !mayAsk(c);
  };
  const save = async (change: Partial<Choices>) => {
    try {
      draw(await choose(change));
      refreshSharedPanel();
      setTone(root.querySelector("#if-share-msg"), "");
    } catch (e) {
      draw(now);
      notSaved(e);
    }
  };

  internet.addEventListener("change", async () => {
    const on = internet.checked;
    internet.checked = now.internet;
    if (on && !(await askInternet())) return;
    await save({ internet: on });
  });
  share.addEventListener("change", async () => {
    const to = share.value as Share;
    share.value = now.share;
    if (to === now.share) return;
    // Less than before needs no question.
    if (to === "none" || (to === "lan" && now.share === "all")) return save({ share: to });
    try {
      if (to === "all" && !now.internet && !(await askInternet())) return;
      if (!(await askShare(to, (await sharedList()).total))) return;
    } catch (e) {
      return notSaved(e);
    }
    await save(to === "all" ? { share: to, internet: true } : { share: to });
  });
  root.querySelector("#if-shared")!.addEventListener("click", () => toggleSharedPanel());
  upload.addEventListener("change", () => {
    const text = upload.value.trim();
    const n = Math.round(Number(text));
    // What is not a speed must not become "no limit": only an empty field is.
    const bad = upload.validity.badInput || Number(text) < 0 || (text !== "" && !Number.isFinite(n));
    const to = bad ? now.upload : text === "" ? 0 : Math.min(Math.max(n, 1), 10_000);
    upload.value = to ? String(to) : "";
    if (to !== now.upload) void save({ upload: to });
  });
  onPlay.addEventListener("change", async () => {
    const on = onPlay.checked;
    onPlay.checked = now.on_play;
    if (on && !(await askOnPlay())) return;
    await save({ on_play: on });
  });
  return () => getChoices().then(draw).catch(() => {});
}

interface RemoteStatus {
  enabled: boolean;
  name: string;
  address: string | null;
  phones: { id: string; name: string; connected: boolean }[];
}

/** "Control from a phone": the switch, the address and the allowed phones. */
function mountPhones(root: HTMLElement): () => Promise<void> {
  const box = root.querySelector<HTMLInputElement>("#if-remote")!;
  const msg = root.querySelector<HTMLElement>("#if-remote-msg")!;
  const list = root.querySelector<HTMLElement>("#if-remote-phones")!;
  const draw = async () => {
    try {
      const s = await invoke<RemoteStatus>("lan_remote_status");
      box.checked = s.enabled;
      setTone(msg, s.enabled && s.address ? t("{name}, address {address}", { name: s.name, address: s.address }) : "");
      list.replaceChildren(...s.phones.map((p) => {
        const row = document.createElement("div");
        row.className = "gr-row-inline";
        const name = document.createElement("span");
        name.className = "gr-grow";
        name.textContent = p.connected ? `${p.name} · ${t("connected")}` : p.name;
        const remove = document.createElement("button");
        remove.className = "gr-btn";
        remove.textContent = t("Remove");
        remove.addEventListener("click", async () => {
          try {
            await invoke("lan_remote_forget", { id: p.id });
            await draw();
          } catch (e) {
            setTone(msg, errorText(e), "error");
          }
        });
        row.append(name, remove);
        return row;
      }));
    } catch (e) {
      setTone(msg, errorText(e), "error");
    }
  };
  box.addEventListener("change", async () => {
    const on = box.checked;
    if (on && !(await askYes(t("Phones in the same network will be able to ask for control. Windows may ask whether to let GOAMP use the network: allow it for private networks. Turn on?"), t("Turn on")))) {
      box.checked = false;
      return;
    }
    try {
      await invoke("lan_remote_set_enabled", { enabled: on });
      await draw();
    } catch (e) {
      await draw();
      setTone(msg, errorText(e), "error");
    }
  });
  return draw;
}
