// The Interface tab of Settings: what used to fill the GOAMP menu with
// switches. Language, window layer, P2P seeding and, in dev builds, feature
// flags; on top, the way back to the choice of genres and artists.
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
import { loadTaste } from "../onboarding/taste";
import { playTasteRadio, showTaste } from "../onboarding/welcome";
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
    <section id="if-taste-block" class="gr-section gr-feature">
      <span class="gr-section-title">${t("Your music")}</span>
      <span id="if-chosen"></span>
      <button id="if-choose" class="gr-btn gr-btn--primary gr-btn--block">${t("Choose genres and artists")}</button>
      <div id="if-chosen-acts" class="gr-row-inline">
        <button id="if-radio" class="gr-btn">${t("Radio for my taste")}</button>
        <button id="if-releases" class="gr-btn">${t("New releases")}</button>
      </div>
      <span id="if-radio-msg" class="gr-msg" role="status"></span>
    </section>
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
          <span class="gr-hint">${t("Shares your downloaded tracks with other GOAMP users and shows Peers in the menu")}</span>
        </span>
      </label>
      <label class="gr-row gr-check">
        <input id="if-taste" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Share my taste (P2P)")}</span>
          <span class="gr-hint">${t("Sends your liked and most played tracks to other GOAMP users for shared charts and recommendations")}</span>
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
    ${isDevMode() ? `
    <section class="gr-section">
      <div class="gr-row-inline"><button id="if-flags" class="gr-btn">${t("Feature Flags")}</button></div>
    </section>` : ""}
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
      if (!(await askYes(t("Seeding shares your downloaded tracks with other GOAMP users over P2P. You are responsible for the content you share. Enable seeding?"), t("Enable")))) return;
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

  const showTasteBlock = () => {
    const { genres, followed } = loadTaste();
    root.querySelector("#if-chosen")!.textContent = genres.length || followed.length
      ? t("Genres: {genres}, artists: {artists}", { genres: genres.length, artists: followed.length })
      : t("Pick what you like: the radio and recommendations start from it, and new releases of your artists show up");
    root.querySelector<HTMLElement>("#if-chosen-acts")!.style.display = genres.length || followed.length ? "" : "none";
    root.querySelector<HTMLElement>("#if-releases")!.style.display = followed.length ? "" : "none";
  };
  const openChoice = (start: "genres" | "releases") => {
    document.getElementById("settings-close")?.click();
    showTaste({ start });
  };
  root.querySelector("#if-choose")!.addEventListener("click", () => openChoice("genres"));
  root.querySelector("#if-releases")!.addEventListener("click", () => openChoice("releases"));
  const radioMsg = root.querySelector("#if-radio-msg");
  root.querySelector("#if-radio")!.addEventListener("click", async () => {
    setTone(radioMsg, t("Finding tracks"));
    try {
      await playTasteRadio();
      setTone(radioMsg, t("Playing. Rate tracks with L (like), D (dislike), N (no opinion): the radio learns from it"));
    } catch (e) {
      setTone(radioMsg, errorText(e), "error");
    }
  });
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
    showTasteBlock();
    getSeedEnabled().then((v) => { seed.checked = v; }).catch(() => {});
    getTasteSharing().then((v) => { taste.checked = v; }).catch(() => {});
  };
}
