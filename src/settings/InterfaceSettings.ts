// The Interface tab of Settings: what used to fill the GOAMP menu with
// switches. Language, window layer, P2P seeding, genres and, in dev builds,
// feature flags.
import { isDiscordEnabled, setDiscordEnabled, discordAvailable } from "../media/discord-presence";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { flushLog } from "../lib/event-log";
import { setTone, errorText } from "../webamp/retro-ui";
import { t, getLang, setLang, LANGS, type Lang } from "../i18n";
import { isOnTop, setOnTop, sendToBack } from "../webamp/window-layer";
import { getSeedEnabled, setSeedEnabled } from "../youtube/seeding-service";
import { askTasteSharing, getTasteSharing, setTasteSharing } from "../recommendations/taste-sharing";
import { isAnalyticsEnabled, setAnalyticsEnabled } from "../lib/analytics";
import { toggleGenrePanel } from "./GenrePanel";
import { toggleFeatureFlagsPanel } from "./FeatureFlagsPanel";
import { isMobile } from "../lib/platform";
import { PRESET_INTERVALS, getPresetSeconds, isPresetSwitchOn, setPresetSeconds, setPresetSwitch } from "../webamp/preset-switch";
import { isMonoFont } from "../webamp/skin-font";
import { setMonoFont } from "../webamp/skin-window";
import { askYes } from "../webamp/ask";

/** Feature flags are a debugging tool: offered only in dev builds or with goamp_dev=1. */
export function isDevMode(): boolean {
  const env = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
  return !!env?.DEV || localStorage.getItem("goamp_dev") === "1";
}

export function mountInterfaceSettings(root: HTMLElement): () => void {
  const desktop = !isMobile();
  root.innerHTML = `
    <section class="gr-section">
      <label class="gr-row-inline" style="gap:8px">
        <span class="gr-label" style="white-space:nowrap">${t("Interface language")}</span>
        <select id="settings-lang" class="gr-select" style="width:auto;flex:none"></select>
      </label>
      <label class="gr-row gr-check">
        <input id="if-mono" type="checkbox" ${isMonoFont() ? "checked" : ""} />
        <span class="gr-check-text">${t("Monospaced font")}</span>
      </label>
    </section>
    ${desktop ? `
    <section class="gr-section">
      <label class="gr-row gr-check">
        <input id="if-ontop" type="checkbox" />
        <span class="gr-check-text"><span>${t("Keep above other windows")}</span></span>
      </label>
      <div class="gr-row-inline">
        <button id="if-toback" class="gr-btn">${t("Send behind other windows")}</button>
      </div>
    </section>` : ""}
    <section class="gr-section">
      <label class="gr-row-inline" style="gap:8px">
        <span class="gr-label">${t("Switch visualizer presets")}</span>
        <select id="if-presets" class="gr-select" style="width:auto;flex:none">
          <option value="0">${t("Never")}</option>
          ${PRESET_INTERVALS.map((s) => `<option value="${s}">${s < 60 ? t("Every {n} s", { n: s }) : t("Every {n} min", { n: s / 60 })}</option>`).join("")}
        </select>
      </label>
    </section>
    <section class="gr-section">
      <label class="gr-row gr-check">
        <input id="if-seed" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Seed downloads (P2P)")}</span>
          <span class="gr-hint">${t("Shares your downloaded tracks with GOAMP users on your local network and shows Peers in the menu")}</span>
        </span>
      </label>
      <label class="gr-row gr-check">
        <input id="if-taste" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Share my taste (P2P)")}</span>
          <span class="gr-hint">${t("Sends your liked and most played tracks to GOAMP users on your local network for shared charts and recommendations")}</span>
        </span>
      </label>
      <label class="gr-row gr-check">
        <input id="if-stats" type="checkbox" ${isAnalyticsEnabled() ? "checked" : ""} />
        <span class="gr-check-text">
          <span>${t("Send usage statistics")}</span>
          <span class="gr-hint">${t("Which features are used and which errors happen. Never what you play or search for")}</span>
        </span>
      </label>
    </section>
    <section class="gr-section">
      <div class="gr-row-inline">
        <button id="if-genres" class="gr-btn">${t("Favorite genres")}</button>
        ${isDevMode() ? `<button id="if-flags" class="gr-btn">${t("Feature Flags")}</button>` : ""}
      </div>
    </section>
    <section class="gr-section">
      <label class="gr-check">
        <input id="if-discord" type="checkbox" ${isDiscordEnabled() ? "checked" : ""} />
        <span class="gr-check-text">${t("Show what I listen to in Discord")}</span>
      </label>
      <span id="if-discord-hint" class="gr-hint">${t("Discord must be running on this computer")}</span>
    </section>
    <section class="gr-section">
      <div class="gr-row-inline">
        <button id="if-log" class="gr-btn">${t("Open the error log")}</button>
        <span id="if-log-msg" class="gr-msg gr-grow"></span>
      </div>
      <span class="gr-hint">${t("Errors are written to a file on this computer. Attach it when you report a problem")}</span>
    </section>
  `;

  const lang = root.querySelector<HTMLSelectElement>("#settings-lang")!;
  for (const l of LANGS) lang.add(new Option(l.name, l.id, false, l.id === getLang()));
  // The window reloads to rebuild every panel in the new language.
  lang.addEventListener("change", () => {
    setLang(lang.value as Lang);
    location.reload();
  });

  const mono = root.querySelector<HTMLInputElement>("#if-mono")!;
  mono.addEventListener("change", () => setMonoFont(mono.checked));

  const onTop = root.querySelector<HTMLInputElement>("#if-ontop");
  onTop?.addEventListener("change", () => setOnTop(onTop.checked));
  root.querySelector("#if-toback")?.addEventListener("click", () => {
    void sendToBack();
    if (onTop) onTop.checked = false;
  });

  const presets = root.querySelector<HTMLSelectElement>("#if-presets")!;
  const showPresets = () => { presets.value = isPresetSwitchOn() ? String(getPresetSeconds()) : "0"; };
  showPresets();
  presets.addEventListener("change", () => {
    const seconds = Number(presets.value);
    if (seconds) setPresetSeconds(seconds);
    setPresetSwitch(seconds > 0);
  });

  const seed = root.querySelector<HTMLInputElement>("#if-seed")!;
  seed.addEventListener("change", async () => {
    // Informed consent before sharing any downloaded audio with peers.
    if (seed.checked) {
      seed.checked = false;
      if (!(await askYes(t("Seeding shares your downloaded tracks with GOAMP users on your local network. You are responsible for the content you share. Enable seeding?"), t("Enable")))) return;
      seed.checked = true;
    }
    setSeedEnabled(seed.checked).catch(() => {});
  });

  const taste = root.querySelector<HTMLInputElement>("#if-taste")!;
  taste.addEventListener("change", async () => {
    if (taste.checked) {
      taste.checked = false;
      if (!(await askTasteSharing())) return;
      taste.checked = true;
    }
    const on = taste.checked;
    setTasteSharing(on).catch(() => { taste.checked = !on; });
  });
  const stats = root.querySelector<HTMLInputElement>("#if-stats")!;
  stats.addEventListener("change", () => setAnalyticsEnabled(stats.checked));

  root.querySelector("#if-genres")?.addEventListener("click", () => toggleGenrePanel());
  root.querySelector("#if-flags")?.addEventListener("click", () => toggleFeatureFlagsPanel());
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

  return () => {
    if (onTop) onTop.checked = isOnTop();
    // The visualizer's menu switches it too.
    showPresets();
    getSeedEnabled().then((v) => { seed.checked = v; }).catch(() => {});
    getTasteSharing().then((v) => { taste.checked = v; }).catch(() => {});
  };
}
