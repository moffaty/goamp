// The Data tab of Settings: everything that leaves this computer, and the
// error log, in one place.
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { isDiscordEnabled, setDiscordEnabled, discordAvailable } from "../media/discord-presence";
import { flushLog } from "../lib/event-log";
import { isAnalyticsEnabled, setAnalyticsEnabled } from "../lib/analytics";
import { askTasteSharing, getTasteSharing, setTasteSharing } from "../recommendations/taste-sharing";
import { getSeedEnabled, setSeedEnabled } from "../youtube/seeding-service";
import { askYes } from "../webamp/ask";
import { setTone, errorText } from "../webamp/retro-ui";
import { isMobile } from "../lib/platform";
import { t } from "../i18n";

export function mountDataSettings(root: HTMLElement): () => void {
  root.innerHTML = `
    <section class="gr-section">
      <label class="gr-row gr-check" data-desktop>
        <input id="if-seed" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Seed downloads (P2P)")}</span>
          <span class="gr-hint">${t("Shares your downloaded tracks with GOAMP users on your local network and shows Peers in the menu")}</span>
        </span>
      </label>
      <label class="gr-row gr-check" data-desktop>
        <input id="if-taste" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Share my taste (P2P)")}</span>
          <span class="gr-hint">${t("Sends your liked and most played tracks to GOAMP users on your local network for shared charts and recommendations")}</span>
        </span>
      </label>
      <span class="gr-hint">${t("While both P2P boxes are off, GOAMP does not look for other users or answer them")}</span>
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
  const seed = root.querySelector<HTMLInputElement>("#if-seed")!;
  seed.addEventListener("change", async () => {
    // Informed consent before sharing any downloaded audio with peers.
    if (seed.checked) {
      seed.checked = false;
      if (!(await askYes(t("Seeding shares your downloaded tracks with GOAMP users on your local network and asks them for tracks you play, so they can see what you look for. You are responsible for the content you share. Enable seeding?"), t("Enable")))) return;
      seed.checked = true;
    }
    const on = seed.checked;
    setSeedEnabled(on).catch((e) => { seed.checked = !on; notSaved(e); });
  });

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
    getSeedEnabled().then((v) => { seed.checked = v; }).catch(() => {});
    getTasteSharing().then((v) => { taste.checked = v; }).catch(() => {});
  };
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
