import { retroPanel, mountPanel } from "../webamp/retro-ui";
import { wireDismiss } from "../lib/ui-utils";
import { mountScrobbleSettings } from "../scrobble/ScrobbleSettings";
import { mountYouTubeSettings } from "./GenrePanel";
import { mountAudioDevices } from "./AudioDevicePanel";
import { t, getLang, setLang, LANGS, type Lang } from "../i18n";

export type SettingsTab = "scrobbling" | "youtube" | "audio";

interface TabDef {
  id: SettingsTab;
  label: string;
  /** Builds the tab's content once; returns what to run each time it is shown. */
  mount: (root: HTMLElement) => () => void;
}

const TABS: TabDef[] = [
  { id: "scrobbling", label: t("Scrobbling"), mount: mountScrobbleSettings },
  { id: "youtube", label: t("YouTube"), mount: mountYouTubeSettings },
  { id: "audio", label: t("Audio output"), mount: mountAudioDevices },
];

let panel: HTMLDivElement | null = null;
let visible = false;
let current: SettingsTab | null = null;
const onShow = new Map<SettingsTab, () => void>();

/** Opens Settings on `tab`, or closes it when that tab is already showing. */
export function toggleSettings(tab: SettingsTab) {
  if (visible && current === tab) {
    closeSettings();
  } else {
    openSettings(tab);
  }
}

export function openSettings(tab: SettingsTab) {
  if (!panel) createWindow();
  if (!panel) return;
  visible = true;
  panel.style.display = "flex";
  selectTab(tab);
}

export function closeSettings() {
  if (!panel) return;
  visible = false;
  panel.style.display = "none";
}

function createWindow() {
  const win = retroPanel({
    id: "settings-window",
    title: t("Settings"),
    width: 400,
    onClose: closeSettings,
    closeId: "settings-close",
    closeLabel: t("Close Settings"),
    // Always over the player, where it is easy to find.
    prefer: ["above", "right", "below", "left"],
  });
  panel = win.panel;

  const tabs = document.createElement("div");
  tabs.className = "gr-tabs";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", t("Settings"));
  win.body.appendChild(tabs);

  for (const tab of TABS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "gr-tab";
    button.id = `settings-tab-${tab.id}`;
    button.textContent = tab.label;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", `settings-pane-${tab.id}`);
    button.addEventListener("click", () => selectTab(tab.id));
    tabs.appendChild(button);

    const pane = document.createElement("div");
    pane.id = `settings-pane-${tab.id}`;
    pane.className = "gr-pane";
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", button.id);
    pane.hidden = true;
    win.body.appendChild(pane);
  }

  // Language for the whole interface; the window reloads to rebuild every panel.
  const langRow = document.createElement("label");
  langRow.className = "gr-row-inline settings-lang";
  langRow.style.cssText = "margin-top:12px;gap:8px";
  langRow.innerHTML = `<span class="gr-label" style="white-space:nowrap">${t("Interface language")}</span>`;
  const select = document.createElement("select");
  select.id = "settings-lang";
  select.className = "gr-select";
  select.style.cssText = "width:auto;flex:none";
  for (const l of LANGS) select.add(new Option(l.name, l.id, false, l.id === getLang()));
  select.addEventListener("change", () => {
    setLang(select.value as Lang);
    location.reload();
  });
  langRow.appendChild(select);
  win.body.appendChild(langRow);

  mountPanel(panel);
  wireDismiss(panel, () => {
    if (visible) closeSettings();
  });
}

function selectTab(id: SettingsTab) {
  if (!panel) return;
  current = id;
  for (const tab of TABS) {
    const active = tab.id === id;
    const button = panel.querySelector<HTMLButtonElement>(`#settings-tab-${tab.id}`);
    const pane = panel.querySelector<HTMLDivElement>(`#settings-pane-${tab.id}`);
    if (!button || !pane) continue;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    pane.hidden = !active;
    if (active) {
      // Content is built the first time a tab is shown, so opening Settings
      // does not ask for audio access or hit the backend for unseen tabs.
      if (!onShow.has(tab.id)) onShow.set(tab.id, tab.mount(pane));
      onShow.get(tab.id)!();
    }
  }
}
