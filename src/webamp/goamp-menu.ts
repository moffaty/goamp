import { invoke } from "@tauri-apps/api/core";
import { isOnTop, setOnTop, sendToBack } from "./window-layer";
import { toggleSearchOverlay } from "../youtube/SearchOverlay";
import { togglePlaylistPanel } from "../playlists/PlaylistPanel";
import { toggleAudioDevicePanel } from "../settings/AudioDevicePanel";
import { toggleScrobbleSettings } from "../scrobble/ScrobbleSettings";
import { toggleFeatureFlagsPanel } from "../settings/FeatureFlagsPanel";
import { toggleVisualizerPanel } from "./VisualizerPanel";
import { toggleMilkdrop } from "./milkdrop-controller";
import { toggleGenrePanel, toggleYouTubeSettings } from "../settings/GenrePanel";
import { toggleRadioPanel } from "../radio/RadioPanel";
import { toggleRecommendationPanel } from "../recommendations/RecommendationPanel";
import { isAutoplayEnabled, toggleAutoplay } from "../features/autoplay/AutoplayFeature";
import { getSeedEnabled, setSeedEnabled } from "../youtube/seeding-service";
import { openFolder, openFiles, loadSkin } from "./file-actions";
import { moodService } from "../recommendations/mood-service";
import type Webamp from "webamp";
import type { UIRegistry } from "../core/UIRegistry";
import { retroIcon } from "./retro";
import { ensureRetroStyles } from "./retro-ui";
let menu: HTMLDivElement | null = null;
let webampRef: Webamp | null = null;
let registryRef: UIRegistry | null = null;
// Cached P2P-seeding preference, refreshed on menu init; toggled via the menu item.
let seedEnabled = false;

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
}

/**
 * Maps registry-registered menu items into the context menu's MenuItem shape.
 * Pure + Tauri-free so it can be unit-tested. Reads `registry.menuItems` live —
 * items registered after the last render still show on the next right-click.
 * Prefixes a separator so dynamic items are visually grouped below the built-ins.
 */
export function buildDynamicMenuItems(registry: UIRegistry | null): MenuItem[] {
  if (!registry || registry.menuItems.length === 0) return [];
  return [
    { label: "", action: () => {}, separator: true },
    ...registry.menuItems.map((i) => ({ label: i.label, action: i.handler, icon: i.icon })),
  ];
}

export function buildSignalMenuItems(
  canonicalId: string,
  _artist: string,
  _title: string
): MenuItem[] {
  const activeMood = moodService.activeMood;

  const boost = (scope: string) => {
    invoke("record_track_signal", { canonicalId, signal: 1, scope }).catch(console.error);
  };
  const block = (scope: string) => {
    invoke("record_track_signal", { canonicalId, signal: -1, scope }).catch(console.error);
  };

  if (activeMood) {
    return [
      {
        label: "↑ Recommend similar",
        action: () =>
          showScopeSubmenu([
            { label: `In ${activeMood} only`, action: () => boost(`mood:${activeMood}`) },
            { label: "Globally (all moods)", action: () => boost("global") },
          ]),
      },
      {
        label: "✕ Don't recommend",
        action: () =>
          showScopeSubmenu([
            { label: `In ${activeMood} only`, action: () => block(`mood:${activeMood}`) },
            { label: "Globally (all moods)", action: () => block("global") },
          ]),
      },
    ];
  }

  return [
    { label: "↑ Recommend similar", action: () => boost("global") },
    { label: "✕ Don't recommend", action: () => block("global") },
  ];
}

let scopeSubmenu: HTMLDivElement | null = null;

function showScopeSubmenu(items: SubMenuItem[]): void {
  if (scopeSubmenu) scopeSubmenu.remove();
  scopeSubmenu = document.createElement("div");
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
  getSeedEnabled().then((v) => { seedEnabled = v; }).catch(() => {});

  // Use capture phase to intercept before Webamp's own context menu
  document.addEventListener("contextmenu", (e) => {
    const target = e.target as HTMLElement;

    // Show on any Webamp element — intercept all to prevent native Webamp menus
    const webampEl = document.getElementById("webamp");
    if (!webampEl || !webampEl.contains(target)) return;

    // Stop Webamp from handling this event
    e.preventDefault();
    e.stopImmediatePropagation();
    showGoampMenu(e.clientX, e.clientY);
  }, true);

  // Close on click outside
  document.addEventListener("mousedown", (e) => {
    if (menu && !menu.contains(e.target as Node)) {
      closeGoampMenu();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menu) {
      closeGoampMenu();
    }
  });
}

function showGoampMenu(x: number, y: number) {
  closeGoampMenu();

  const onTop = isOnTop();
  const autoplayEnabled = isAutoplayEnabled();

  const items: MenuItem[] = [
    // ── Window z-order ───────────────────────────────────────────────
    {
      // Persistent toggle — pins the window above all others.
      label: `${onTop ? "✓ " : "  "}On-Top`,
      action: () => setOnTop(!onTop),
    },
    {
      // One-shot action (no checkmark) — drops the window to the back once.
      label: "To-Bottom",
      action: () => { void sendToBack(); },
    },
    {
      label: `${autoplayEnabled ? "✓ " : "  "}Autoplay (Infinite Playlist)`,
      action: () => toggleAutoplay(),
    },
    {
      // Opt-in P2P seeding of downloaded tracks (default off).
      label: `${seedEnabled ? "✓ " : "  "}Seed downloads (P2P)`,
      action: () => {
        if (!seedEnabled) {
          // Informed consent before sharing any downloaded audio with peers.
          const ok = confirm(
            "Seeding shares your downloaded tracks with other GOAMP users over P2P. " +
              "You are responsible for the content you share. Enable seeding?"
          );
          if (!ok) return;
        }
        seedEnabled = !seedEnabled;
        setSeedEnabled(seedEnabled).catch(() => {});
      },
    },
    { label: "Search", shortcut: "Ctrl+Y", action: () => toggleSearchOverlay(), separator: true },
    { label: "Genres", shortcut: "Ctrl+G", action: () => toggleGenrePanel() },
    { label: "Internet Radio", shortcut: "Ctrl+R", action: () => toggleRadioPanel() },
    { label: "Recommendations", shortcut: "Ctrl+Shift+R", action: () => toggleRecommendationPanel() },
    { label: "Playlists", shortcut: "Ctrl+P", action: () => togglePlaylistPanel() },
    { label: "Visualizer", shortcut: "Ctrl+V", action: () => toggleMilkdrop() },
    { label: "Visualizer Presets", shortcut: "V", action: () => toggleVisualizerPanel() },
    {
      label: "Open Folder",
      shortcut: "Ctrl+O",
      action: () => { if (webampRef) openFolder(webampRef); },
      separator: true,
      icon: "folder",
    },
    {
      label: "Open Files",
      shortcut: "Ctrl+Shift+O",
      action: () => { if (webampRef) openFiles(webampRef); },
      icon: "folder",
    },
    {
      label: "Load Skin",
      shortcut: "Ctrl+S",
      action: () => { if (webampRef) loadSkin(webampRef); },
      separator: true,
    },
    { label: "Audio Devices", shortcut: "Ctrl+D", action: () => toggleAudioDevicePanel() },
    {
      label: "Scrobbling",
      shortcut: "Ctrl+Shift+L",
      action: () => toggleScrobbleSettings(),
    },
    {
      label: "YouTube Settings",
      shortcut: "Ctrl+Shift+Y",
      action: () => toggleYouTubeSettings(),
      separator: true,
    },
    { label: "Feature Flags", shortcut: "Ctrl+Shift+`", action: () => toggleFeatureFlagsPanel() },
  ];

  const state = (webampRef as any)?.store?.getState?.();
  const currentTrack = state?.tracks?.[state?.playlist?.currentTrack];
  if (currentTrack) {
    const canonicalId = `${currentTrack.artist ?? ""}:${currentTrack.defaultName ?? ""}:${currentTrack.url ?? ""}`;
    items.push({ label: "", action: () => {}, separator: true });
    items.push(...buildSignalMenuItems(canonicalId, currentTrack.artist ?? "", currentTrack.defaultName ?? ""));
  }

  // Dynamic items registered by feature modules via ctx.ui.registerMenuItem.
  items.push(...buildDynamicMenuItems(registryRef));

  menu = document.createElement("div");
  menu.id = "goamp-context-menu";
  // Same face, bevel and type as the panel windows (retro-ui.ts).
  ensureRetroStyles();
  menu.style.cssText = `
    position: fixed; z-index: 20000;
    background: var(--gr-face); border: 2px solid;
    border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi);
    padding: 4px 0; min-width: 216px;
    font-family: var(--gr-font); font-size: 12px; line-height: 16px;
    box-shadow: 2px 2px 0 rgba(0,0,0,0.45);
  `;

  // Position: ensure it stays within viewport
  menu.style.left = `${Math.min(x, window.innerWidth - 220)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - items.length * 26 - 20)}px`;

  for (const item of items) {
    if (item.separator) {
      const sep = document.createElement("div");
      sep.style.cssText = "height:1px; background:var(--gr-lo); border-bottom:1px solid var(--gr-hi); margin:4px 8px;";
      menu.appendChild(sep);
    }

    const row = document.createElement("div");
    row.style.cssText = `
      display: flex; justify-content: space-between; align-items: center;
      padding: 4px 12px; cursor: pointer; color: var(--gr-text);
    `;
    row.addEventListener("mouseenter", () => { row.style.background = "var(--gr-raised)"; });
    row.addEventListener("mouseleave", () => { row.style.background = "none"; });
    row.addEventListener("click", () => {
      closeGoampMenu();
      item.action();
    });

    const label = document.createElement("span");
    // Every label starts with the same 8px icon column, empty when the item
    // has no glyph, so the labels line up.
    const iconMarkup = item.icon ? retroIcon(item.icon) : "";
    const iconSpan = document.createElement("span");
    iconSpan.className = "goamp-menu-icon";
    iconSpan.innerHTML = iconMarkup;
    iconSpan.style.cssText = "display:inline-flex;align-items:center;width:8px;margin-right:8px;color:var(--gr-text-3);";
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

  document.body.appendChild(menu);
}

function closeGoampMenu() {
  if (menu) {
    menu.remove();
    menu = null;
  }
}

