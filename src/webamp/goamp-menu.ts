import { moodName } from "../i18n/moods";
import { toggleSearchOverlay } from "../youtube/SearchOverlay";
import { togglePlaylistPanel } from "../playlists/PlaylistPanel";
import { toggleJumpPanel } from "../playlists/JumpPanel";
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
import { isAutoplayEnabled, rateInMood, ratePlaying, toggleAutoplay } from "../features/autoplay/AutoplayFeature";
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
import { listKeys } from "../lib/list-keys";
import { t } from "../i18n";
import { loadTaste } from "../onboarding/taste";
import { showTaste } from "../onboarding/welcome";
import { menuUsed } from "../onboarding/hints";
import { closeCard } from "../onboarding/hint-card";
import { toggleKeysPanel } from "../settings/KeysPanel";
import { initSkinTips } from "./skin-tips";
import { openSheet } from "../phone/sheet";
let menu: HTMLDivElement | null = null;
let webampRef: Webamp | null = null;
let registryRef: UIRegistry | null = null;
// Cached P2P-seeding preference, refreshed on menu init; toggled via the menu item.
// Shortcuts are bound once, even if the menu is initialised again.
let shortcutsBound = false;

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

export function buildSignalMenuItems(): MenuItem[] {
  const mood = moodService.activeMood;
  const item = (k: "l" | "d", label: string, icon: string): MenuItem => ({
    label,
    icon,
    shortcut: k.toUpperCase(),
    action: () => {
      if (!mood) return void ratePlaying(k);
      // The second step takes the menu's place.
      showMenu([
        { label: t("In {activeMood} only", { activeMood: moodName(mood) }), action: () => void rateInMood(k, mood), section: label },
        { label: t("Globally (all moods)"), action: () => void ratePlaying(k) },
      ], menuAt.x, menuAt.y);
    },
  });
  return [item("l", t("I like it"), "up"), item("d", t("Not for me"), "down")];
}

function playPause() {
  const player = webampRef as any;
  if (player?.store?.getState?.().media?.status === "PLAYING") player.pause();
  else player?.play?.();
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
    bindShortcuts(() => [
      ...shortcutCommands().map((c) => ({ keys: c.shortcut!, run: c.action })),
      { keys: "Space", run: playPause },
    ]);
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
  initSkinTips();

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
    { label: t("Find in the queue"), shortcut: "J", action: () => toggleJumpPanel(webampRef) },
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
    { label: t("Keyboard shortcuts"), shortcut: "F1", action: () => showKeys(), desktopOnly: true },
    { label: t("Settings…"), shortcut: "Ctrl+,", action: () => toggleSettings() },
  ];
}

export function showKeys(): void {
  toggleKeysPanel(shortcutCommands());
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

function goampMenuItems(): MenuItem[] {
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
    const signals = buildSignalMenuItems();
    signals[0].section = t("Now playing");
    items.push(...signals, pick("Find in the queue"));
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
    pick("Keyboard shortcuts"),
    pick("Settings…"),
  );

  // Dynamic items registered by feature modules via ctx.ui.registerMenuItem.
  items.push(...buildDynamicMenuItems(registryRef, { p2p: isSeedEnabledCached() }));

  items.push(
    { label: "", action: () => {}, separator: true, desktopOnly: true },
    { label: t("Hide to tray"), action: () => hideToTray(), desktopOnly: true },
    { label: t("Quit GOAMP"), action: () => void quitApp(), desktopOnly: true },
  );

  return items;
}

function showGoampMenu(x: number, y: number) {
  showMenu(goampMenuItems(), x, y);
}

/** The "More" tab: the menu without what has a place of its own on a phone. */
export function phoneMenuItems(): MenuItem[] {
  const elsewhere = new Set([t("I like it"), t("Not for me"), t("Find in the queue"), t("Search"), t("Internet Radio"), t("Playlists"), t("Lyrics"), t("Visualizer")]);
  return forPlatform(goampMenuItems(), true).filter((i) => i.label && !elsewhere.has(i.label));
}

let menuAt = { x: 0, y: 0 };
/** What had the keyboard before the menu took it. */
let focusBefore: HTMLElement | null = null;

function showMenu(items: MenuItem[], x: number, y: number) {
  closeGoampMenu();
  closeCard();
  menuAt = { x, y };
  focusBefore = document.activeElement as HTMLElement | null;
  const mobile = isMobile();
  const shown = forPlatform(items, mobile);
  if (mobile) {
    openSheet("", shown.filter((i) => i.label).flatMap((i) => [
      ...(i.section ? [{ label: i.section, heading: true }] : []),
      { label: i.label, icon: i.icon, checked: i.checked, run: i.action },
    ]));
    return;
  }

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
    row.addEventListener("mouseenter", () => { row.style.background = "var(--gr-raised)"; });
    row.addEventListener("mouseleave", () => { row.style.background = "none"; });
    row.addEventListener("focus", () => { row.style.background = "var(--gr-raised)"; });
    row.addEventListener("blur", () => { row.style.background = "none"; });
    row.style.outline = "none";
    row.addEventListener("click", () => {
      closeGoampMenu();
      item.action();
      menuUsed(item.label, item.shortcut);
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

  // The arrows start from the first row.
  listKeys(menu, "[role^=menuitem]");
  menu.tabIndex = -1;
  menu.style.outline = "none";
  menu.focus({ preventScroll: true });

  // Keep the menu inside the window, measured after it is laid out.
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - rect.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - rect.height - 4))}px`;
}

function closeGoampMenu() {
  if (menu) {
    const hadFocus = menu.contains(document.activeElement);
    menu.remove();
    menu = null;
    if (hadFocus) focusBefore?.focus?.({ preventScroll: true });
  }
}

