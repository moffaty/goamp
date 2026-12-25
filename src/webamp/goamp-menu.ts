import { moodName } from "../i18n/moods";
import { invoke } from "@tauri-apps/api/core";
import { toggleSearchOverlay } from "../youtube/SearchOverlay";
import { togglePlaylistPanel } from "../playlists/PlaylistPanel";
import { toggleLibraryPanel } from "../library/LibraryPanel";
import { toggleSettings } from "../settings/SettingsWindow";
import { toggleFeatureFlagsPanel } from "../settings/FeatureFlagsPanel";
import { isVisualizerPanelOpen, toggleVisualizerPanel } from "./VisualizerPanel";
import { isPresetSwitchOn, randomPreset, setPresetSwitch } from "./preset-switch";
import { isInMilkdrop, milkdropFullscreen, toggleMilkdrop } from "./milkdrop-controller";
import { toggleGenrePanel } from "../settings/GenrePanel";
import { toggleRadioPanel } from "../radio/RadioPanel";
import { toggleRecommendationPanel } from "../recommendations/RecommendationPanel";
import { toggleLyricsPanel, isLyricsOpen } from "../lyrics/LyricsPanel";
import { toggleSleepTimerPanel, sleepTimerLabel } from "../audio/SleepTimerPanel";
import { getSleepTimer } from "../audio/sleep-timer";
import { pendingUpdateVersion, showUpdateWindow } from "../updater/UpdateNotification";
import { isAutoplayEnabled, toggleAutoplay } from "../features/autoplay/AutoplayFeature";
import { getSeedEnabled, isSeedEnabledCached } from "../youtube/seeding-service";
import { openFolder, openFiles } from "./file-actions";
import { toggleSkinsPanel } from "../skins/SkinsPanel";
import { moodService } from "../recommendations/mood-service";
import type Webamp from "webamp";
import type { UIRegistry } from "../core/UIRegistry";
import { retroIcon } from "./retro";
import { ensureRetroStyles } from "./retro-ui";
import { applySkinColors, ensureSkinStyles } from "./skin-window";
import { bindShortcuts } from "./shortcuts";
import { hideToTray, quitApp } from "./app-window";
import { isMobile } from "../lib/platform";
import { t } from "../i18n";
import { loadTaste } from "../onboarding/taste";
import { showTaste } from "../onboarding/welcome";
let menu: HTMLDivElement | null = null;
let webampRef: Webamp | null = null;
let registryRef: UIRegistry | null = null;
// Cached P2P-seeding preference, refreshed on menu init; toggled via the menu item.
// Shortcuts are bound once, even if the menu is initialised again.
let shortcutsBound = false;

interface SubMenuItem {
  label: string;
  action: () => void;
}

export interface MenuItem {
  label: string;
  shortcut?: string;
  action: () => void;
  separator?: boolean;
  /** Optional retro glyph name (see retroIcon); rendered before the label. */
  icon?: string;
  /** Starts a new labelled group in the menu. */
  section?: string;
  /** A toggle: true shows a check mark in the icon column. */
  checked?: boolean;
  /**
   * Works only on desktop (window layering, folder scan, output device):
   * left out of the menu and the shortcuts in mobile mode, not disabled.
   */
  desktopOnly?: boolean;
}

/** The items that exist on this platform: desktop-only ones go on mobile. */
export function forPlatform<T extends { desktopOnly?: boolean }>(
  items: T[],
  mobile: boolean = isMobile()
): T[] {
  return mobile ? items.filter((i) => !i.desktopOnly) : items;
}

/**
 * Maps registry-registered menu items into the context menu's MenuItem shape.
 * Pure + Tauri-free so it can be unit-tested. Reads `registry.menuItems` live —
 * items registered after the last render still show on the next right-click.
 * Prefixes a separator so dynamic items are visually grouped below the built-ins.
 */
export function buildDynamicMenuItems(registry: UIRegistry | null, opts: { p2p?: boolean } = {}): MenuItem[] {
  // Peers lists P2P connections, so it shows only while seeding is on.
  const entries = (registry?.menuItems ?? []).filter((i) => opts.p2p !== false || i.icon !== "peers");
  if (entries.length === 0) return [];
  return [
    { label: "", action: () => {}, separator: true },
    ...entries.map((i) => ({ label: i.label, action: i.handler, icon: i.icon })),
  ];
}

export function buildSignalMenuItems(
  canonicalId: string,
  _artist: string,
  _title: string
): MenuItem[] {
  const activeId = moodService.activeMood;
  const activeMood = activeId ? moodName(activeId) : null;

  const boost = (scope: string) => {
    invoke("record_track_signal", { canonicalId, signal: 1, scope }).catch(console.error);
  };
  const block = (scope: string) => {
    invoke("record_track_signal", { canonicalId, signal: -1, scope }).catch(console.error);
  };

  if (activeMood) {
    return [
      {
        label: t("More like this"),
        icon: "up",
        action: () =>
          showScopeSubmenu([
            { label: t("In {activeMood} only", { activeMood }), action: () => boost(`mood:${activeId}`) },
            { label: t("Globally (all moods)"), action: () => boost("global") },
          ]),
      },
      {
        label: t("Not for me"),
        icon: "down",
        action: () =>
          showScopeSubmenu([
            { label: t("In {activeMood} only", { activeMood }), action: () => block(`mood:${activeId}`) },
            { label: t("Globally (all moods)"), action: () => block("global") },
          ]),
      },
    ];
  }

  return [
    { label: t("More like this"), icon: "up", action: () => boost("global") },
    { label: t("Not for me"), icon: "down", action: () => block("global") },
  ];
}

let scopeSubmenu: HTMLDivElement | null = null;

function showScopeSubmenu(items: SubMenuItem[]): void {
  if (scopeSubmenu) scopeSubmenu.remove();
  scopeSubmenu = document.createElement("div");
  scopeSubmenu.classList.add("goamp-skin-colors");
  applySkinColors(scopeSubmenu);
  scopeSubmenu.style.cssText = `
    position: fixed; z-index: 20001; padding: 4px 0;
    background: var(--gr-face); border: 2px solid;
    border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi);
    font-family: var(--gr-font); font-size: 12px; line-height: 16px; color: var(--gr-text);
    box-shadow: 2px 2px 0 rgba(0,0,0,0.45);
    min-width: 160px;
  `;
  items.forEach((item) => {
    const row = document.createElement("div");
    row.style.cssText = "padding: 4px 12px; cursor: pointer;";
    row.textContent = item.label;
    row.addEventListener("mouseenter", () => (row.style.background = "var(--gr-raised)"));
    row.addEventListener("mouseleave", () => (row.style.background = ""));
    row.addEventListener("click", () => {
      item.action();
      scopeSubmenu?.remove();
      scopeSubmenu = null;
      closeGoampMenu();
    });
    scopeSubmenu!.appendChild(row);
  });
  const menuEl = document.getElementById("goamp-context-menu");
  if (menuEl) {
    const rect = menuEl.getBoundingClientRect();
    scopeSubmenu.style.left = `${rect.right + 2}px`;
    scopeSubmenu.style.top = `${rect.top}px`;
  }
  document.body.appendChild(scopeSubmenu);
  setTimeout(() => {
    document.addEventListener(
      "mousedown",
      () => {
        scopeSubmenu?.remove();
        scopeSubmenu = null;
      },
      { once: true }
    );
  }, 0);
}

export function initGoampMenu(webamp: Webamp, registry?: UIRegistry) {
  webampRef = webamp;
  registryRef = registry ?? null;

  // Load the persisted seeding preference so the menu checkbox reflects it.
  // Loads the seeding state the menu shows Peers by.
  getSeedEnabled().catch(() => {});

  // Use capture phase to intercept before Webamp's own context menu
  document.addEventListener("contextmenu", (e) => {
    const target = e.target as HTMLElement;

    // Show on any Webamp element — intercept all to prevent native Webamp menus
    const webampEl = document.getElementById("webamp");
    if (!webampEl || !webampEl.contains(target)) return;
    // GOAMP's own windows sit inside #webamp too, and some have their own
    // menus (search results). Let the event reach them, stop it at the
    // window body so Webamp's menu stays out, and fall back to the GOAMP
    // menu when nothing in the window took it.
    const body = target.closest(".goamp-skin-body");
    if (body) {
      body.addEventListener("contextmenu", (ev) => {
        ev.stopPropagation();
        if (ev.defaultPrevented) return;
        ev.preventDefault();
        showGoampMenu((ev as MouseEvent).clientX, (ev as MouseEvent).clientY);
      }, { once: true });
      return;
    }

    // Stop Webamp from handling this event
    e.preventDefault();
    e.stopImmediatePropagation();
    if (isInMilkdrop(target)) showMenu(visualizerItems(), e.clientX, e.clientY);
    else showGoampMenu(e.clientX, e.clientY);
  }, true);

  // Every command with a shortcut works from the keyboard, not only from
  // the menu that advertises it.
  if (!shortcutsBound) {
    shortcutsBound = true;
    bindShortcuts(() => shortcutCommands().map((c) => ({ keys: c.shortcut!, run: c.action })));
  }

  // The button at the left of the player's title bar ("Winamp Menu") opens
  // the GOAMP menu: the one visible way in, besides right-click.
  const onOptionButton = (e: Event): HTMLElement | null =>
    (e.target as HTMLElement | null)?.closest?.("#webamp #option-context") ?? null;
  document.addEventListener("mousedown", (e) => {
    if (!onOptionButton(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  document.addEventListener("click", (e) => {
    const btn = onOptionButton(e);
    if (!btn) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (menu?.isConnected) { closeGoampMenu(); return; }
    const r = btn.getBoundingClientRect();
    showGoampMenu(r.left, r.bottom + 2);
  }, true);
  document.querySelector("#webamp #option")?.setAttribute("title", t("GOAMP menu"));

  // Close on click outside
  document.addEventListener("mousedown", (e) => {
    if (menu && !menu.contains(e.target as Node)) {
      closeGoampMenu();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu) {
      // Only the menu: the windows under it listen for Escape too.
      e.stopImmediatePropagation();
      closeGoampMenu();
    }
  }, true);
}

/**
 * Every GOAMP command with a keyboard shortcut. The menu shows these keys and
 * bindShortcuts() listens for the same list, so the two cannot drift apart.
 */
export function shortcutCommands(): MenuItem[] {
  return forPlatform(allShortcutCommands());
}

function allShortcutCommands(): MenuItem[] {
  return [
    { label: t("Search"), shortcut: "Ctrl+Y", action: () => toggleSearchOverlay(), section: t("Listen") },
    { label: t("Internet Radio"), shortcut: "Ctrl+I", action: () => toggleRadioPanel() },
    { label: t("Genres"), shortcut: "Ctrl+G", action: () => toggleGenrePanel() },
    { label: t("Recommendations"), shortcut: "Ctrl+E", action: () => toggleRecommendationPanel() },
    { label: t("Playlists"), shortcut: "Ctrl+P", action: () => togglePlaylistPanel() },
    {
      label: t("Library"),
      shortcut: "Ctrl+B",
      action: () => { if (webampRef) toggleLibraryPanel(webampRef); },
      // Android's picker gives no folder path to scan.
      desktopOnly: true,
    },
    {
      label: t("Open Folder"),
      shortcut: "Ctrl+O",
      action: () => { if (webampRef) openFolder(webampRef); },
      icon: "folder",
      section: t("Files"),
      // Android's picker gives no folder path to scan (stage 1: files only).
      desktopOnly: true,
    },
    {
      label: t("Open Files"),
      shortcut: "Ctrl+Shift+O",
      action: () => { if (webampRef) openFiles(webampRef); },
      icon: "folder",
      // The first Files item on a phone, where Open Folder is hidden.
      section: isMobile() ? t("Files") : undefined,
    },
    { label: t("Visualizer"), shortcut: "Ctrl+M", action: () => toggleMilkdrop(), section: t("View") },
    { label: t("Visualizer Presets"), shortcut: "Ctrl+Shift+M", action: () => toggleVisualizerPanel() },
    { label: t("Lyrics"), shortcut: "Ctrl+L", action: () => toggleLyricsPanel() },
    {
      label: t("Skins"),
      shortcut: "Ctrl+S",
      action: () => toggleSkinsPanel(),
    },
    {
      label: t("Audio Devices"),
      shortcut: "Ctrl+D",
      action: () => toggleSettings("audio"),
      section: t("Settings"),
      // Android routes audio itself; the WebView cannot pick an output.
      desktopOnly: true,
    },
    {
      label: t("Scrobbling"),
      shortcut: "Ctrl+Shift+L",
      action: () => toggleSettings("scrobbling"),
      section: isMobile() ? t("Settings") : undefined,
    },
    { label: t("YouTube Settings"), shortcut: "Ctrl+Shift+Y", action: () => toggleSettings("youtube") },
    { label: t("Feature Flags"), shortcut: "Ctrl+Shift+`", action: () => toggleFeatureFlagsPanel() },
    { label: t("Settings…"), shortcut: "Ctrl+,", action: () => toggleSettings() },
  ];
}

/** Right click on the visualizer: what to do with its picture. */
function visualizerItems(): MenuItem[] {
  return [
    { label: t("Choose a preset…"), shortcut: "Ctrl+Shift+M", action: () => { if (!isVisualizerPanelOpen()) toggleVisualizerPanel(); }, section: t("Visualizer") },
    { label: t("Random preset"), action: () => randomPreset() },
    { label: t("Switch presets automatically"), checked: isPresetSwitchOn(), action: () => setPresetSwitch(!isPresetSwitchOn()) },
    { label: "", action: () => {}, separator: true },
    { label: t("Full screen"), action: () => milkdropFullscreen(), desktopOnly: true },
    { label: t("Close the visualizer"), shortcut: "Ctrl+M", action: () => toggleMilkdrop() },
  ];
}

function showGoampMenu(x: number, y: number) {
  const autoplayEnabled = isAutoplayEnabled();
  const commands = allShortcutCommands();
  const pick = (label: string) => commands.find((c) => c.label === t(label))!;

  const items: MenuItem[] = [];

  // An update the user put off with "Later" stays one click away.
  const updateVersion = pendingUpdateVersion();
  if (updateVersion) {
    items.push({ label: t("Update to {v}", { v: updateVersion ?? "" }), action: () => showUpdateWindow(), section: t("Update") });
  }

  // What is playing comes first: rating it is the most frequent action.
  const state = (webampRef as any)?.store?.getState?.();
  const currentTrack = state?.tracks?.[state?.playlist?.currentTrack];
  // The row a fresh player shows is a hint, not music.
  if (currentTrack && !String(currentTrack.url ?? "").startsWith("data:")) {
    const canonicalId = `${currentTrack.artist ?? ""}:${currentTrack.defaultName ?? ""}:${currentTrack.url ?? ""}`;
    const signals = buildSignalMenuItems(canonicalId, currentTrack.artist ?? "", currentTrack.defaultName ?? "");
    signals[0].section = t("Now playing");
    items.push(...signals);
  }

  // Actions only; switches and rarely used windows live in Settings.
  const milkdropOpen = !!state?.windows?.genWindows?.milkdrop?.open;
  items.push(
    pick("Search"),
    pick("Internet Radio"),
    pick("Playlists"),
    pick("Library"),
    pick("Recommendations"),
    // Only for those who follow somebody.
    ...(loadTaste().followed.length ? [{ label: t("New releases"), action: () => showTaste({ start: "releases" }) }] : []),
    {
      label: t("Autoplay similar music"),
      checked: autoplayEnabled,
      action: () => toggleAutoplay(),
    },
    {
      label: sleepTimerLabel(),
      checked: getSleepTimer().mode !== "off",
      action: () => toggleSleepTimerPanel(),
    },
    pick("Open Folder"),
    pick("Open Files"),
    { ...pick("Visualizer"), checked: milkdropOpen },
    // Presets only make sense while the visualizer is on screen.
    ...(milkdropOpen ? [pick("Visualizer Presets")] : []),
    { ...pick("Lyrics"), checked: isLyricsOpen() },
    pick("Skins"),
    { label: "", action: () => {}, separator: true },
    pick("Settings…"),
  );

  // Dynamic items registered by feature modules via ctx.ui.registerMenuItem.
  items.push(...buildDynamicMenuItems(registryRef, { p2p: isSeedEnabledCached() }));

  items.push(
    { label: "", action: () => {}, separator: true, desktopOnly: true },
    { label: t("Hide to tray"), action: () => hideToTray(), desktopOnly: true },
    { label: t("Quit GOAMP"), action: () => void quitApp(), desktopOnly: true },
  );

  showMenu(items, x, y);
}

function showMenu(items: MenuItem[], x: number, y: number) {
  closeGoampMenu();
  const mobile = isMobile();
  const shown = forPlatform(items, mobile);

  menu = document.createElement("div");
  menu.id = "goamp-context-menu";
  menu.setAttribute("role", "menu");
  // Same face, bevel and type as the panel windows, in the skin's colors.
  ensureRetroStyles();
  ensureSkinStyles();
  menu.style.cssText = `
    position: fixed; z-index: 20000;
    background: var(--gr-face); border: 2px solid;
    border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi);
    padding: 4px 0; min-width: 232px;
    font-family: var(--gr-font); font-size: 12px; line-height: 16px;
    box-shadow: 2px 2px 0 rgba(0,0,0,0.45);
  `;
  menu.classList.add("goamp-skin-colors");
  applySkinColors(menu);

  let first = true;
  for (const item of shown) {
    if (item.section || item.separator) {
      if (!first) {
        const sep = document.createElement("div");
        sep.style.cssText = "height:1px; background:var(--gr-lo); border-bottom:1px solid var(--gr-hi); margin:4px 8px;";
        menu.appendChild(sep);
      }
      if (item.section) {
        const head = document.createElement("div");
        head.className = "goamp-menu-section";
        head.textContent = item.section;
        head.style.cssText = "padding: 4px 12px 0; color: var(--gr-text-3); font-size: 11px;";
        menu.appendChild(head);
      }
    }
    first = false;

    const row = document.createElement("div");
    row.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemcheckbox");
    if (item.checked !== undefined) row.setAttribute("aria-checked", String(item.checked));
    row.style.cssText = `
      display: flex; justify-content: space-between; align-items: center;
      padding: 4px 12px; cursor: pointer; color: var(--gr-text);
    `;
    // Finger-sized rows on a phone.
    if (mobile) row.style.padding = "10px 16px";
    row.addEventListener("mouseenter", () => { row.style.background = "var(--gr-raised)"; });
    row.addEventListener("mouseleave", () => { row.style.background = "none"; });
    row.addEventListener("click", () => {
      closeGoampMenu();
      item.action();
    });

    const label = document.createElement("span");
    // Every label starts with the same 8px icon column, so the labels line
    // up. A checked toggle shows a check mark there.
    const iconName = item.checked ? "check" : item.icon;
    const iconSpan = document.createElement("span");
    iconSpan.className = "goamp-menu-icon";
    iconSpan.innerHTML = iconName ? retroIcon(iconName) : "";
    iconSpan.style.cssText = `display:inline-flex;align-items:center;width:8px;margin-right:8px;color:${item.checked ? "var(--gr-lcd)" : "var(--gr-text-3)"};`;
    label.style.cssText = "display:inline-flex;align-items:center;white-space:pre;";
    label.prepend(iconSpan);
    label.append(item.label);

    const shortcut = document.createElement("span");
    shortcut.textContent = item.shortcut || "";
    shortcut.style.cssText = "color: var(--gr-text-3); font-family: var(--gr-mono); font-size: 11px; margin-left: 24px;";

    row.appendChild(label);
    row.appendChild(shortcut);
    menu.appendChild(row);
  }

  // A long menu scrolls instead of running off a short screen.
  menu.style.maxHeight = `${window.innerHeight - 8}px`;
  menu.style.overflowY = "auto";
  document.body.appendChild(menu);

  // Keep the menu inside the window, measured after it is laid out.
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - rect.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - rect.height - 4))}px`;
}

function closeGoampMenu() {
  if (menu) {
    menu.remove();
    menu = null;
  }
}

