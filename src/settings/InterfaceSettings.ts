// The Interface tab of Settings: what used to fill the GOAMP menu with
// switches. Language, window layer and, in dev builds, feature flags; on top, the way back to the choice of genres and artists.
import { setTone, errorText } from "../webamp/retro-ui";
import { saveSessionNow } from "../playlists/session";
import { t, getLang, setLang, LANGS, type Lang } from "../i18n";
import { isOnTop, setOnTop, sendToBack } from "../webamp/window-layer";
import { loadTaste } from "../onboarding/taste";
import { playTasteRadio, showTaste } from "../onboarding/welcome";
import { toggleFeatureFlagsPanel } from "./FeatureFlagsPanel";
import { hintsOn, restartHelp, setHintsOn } from "../onboarding/hints";
import { showKeys } from "../webamp/goamp-menu";
import { isMobile } from "../lib/platform";
import { PRESET_INTERVALS, getPresetSeconds, isPresetSwitchOn, setPresetSeconds, setPresetSwitch } from "../webamp/preset-switch";
import { isMonoFont } from "../webamp/skin-font";
import { setMonoFont } from "../webamp/skin-window";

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
      <span class="gr-hint">${t("The player restarts in the new language, the queue stays")}</span>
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
      <span class="gr-section-title">${t("Hints")}</span>
      <label class="gr-row gr-check">
        <input id="if-hints" type="checkbox" ${hintsOn() ? "checked" : ""} />
        <span class="gr-check-text">${t("Show hints")}</span>
      </label>
      <div class="gr-row-inline">
        <button id="if-tour" class="gr-btn">${t("Show the player again")}</button>
        ${desktop ? `<button id="if-keys" class="gr-btn">${t("Keyboard shortcuts")}</button>` : ""}
      </div>
    </section>
    ${isDevMode() ? `
    <section class="gr-section">
      <div class="gr-row-inline"><button id="if-flags" class="gr-btn">${t("Feature Flags")}</button></div>
    </section>` : ""}
  `;

  const lang = root.querySelector<HTMLSelectElement>("#settings-lang")!;
  for (const l of LANGS) lang.add(new Option(l.name, l.id, false, l.id === getLang()));
  // The window reloads to rebuild every panel in the new language.
  lang.addEventListener("change", async () => {
    setLang(lang.value as Lang);
    await saveSessionNow().catch(() => {});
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
      setTone(radioMsg, t("Playing. Mark what you like: the radio learns from it"));
    } catch (e) {
      setTone(radioMsg, errorText(e), "error");
    }
  });
  const hints = root.querySelector<HTMLInputElement>("#if-hints")!;
  hints.addEventListener("change", () => setHintsOn(hints.checked));
  root.querySelector("#if-tour")!.addEventListener("click", () => {
    document.getElementById("settings-close")?.click();
    restartHelp();
  });
  root.querySelector("#if-keys")?.addEventListener("click", () => showKeys());
  root.querySelector("#if-flags")?.addEventListener("click", () => toggleFeatureFlagsPanel());
  return () => {
    if (onTop) onTop.checked = isOnTop();
    // The visualizer's menu switches it too.
    showPresets();
    hints.checked = hintsOn();
    showTasteBlock();
  };
}
