import { closeSheet } from "../phone/sheet";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../recommendations/mood-service", () => ({
  moodService: { activeMood: "calm" },
}));

// Mock all panel imports before importing the module
vi.mock("../youtube/SearchOverlay", () => ({
  toggleSearchOverlay: vi.fn(),
}));
vi.mock("../playlists/PlaylistPanel", () => ({
  togglePlaylistPanel: vi.fn(),
}));
vi.mock("../features/autoplay/AutoplayFeature", () => ({
  isAutoplayEnabled: () => false,
  toggleAutoplay: vi.fn(),
  ratePlaying: vi.fn(),
  rateInMood: vi.fn(),
}));
vi.mock("../settings/SettingsWindow", () => ({
  toggleSettings: vi.fn(),
}));
vi.mock("../settings/FeatureFlagsPanel", () => ({
  toggleFeatureFlagsPanel: vi.fn(),
}));
vi.mock("./VisualizerPanel", () => ({
  toggleVisualizerPanel: vi.fn(),
}));
vi.mock("./bridge", () => ({
  openFolder: vi.fn(),
  openFiles: vi.fn(),
  loadSkin: vi.fn(),
}));

import { initGoampMenu, buildSignalMenuItems, buildDynamicMenuItems, shortcutCommands, forPlatform } from "./goamp-menu";
import { setMobileForTests } from "../lib/platform";
import { toggleSearchOverlay } from "../youtube/SearchOverlay";
import { toggleSettings } from "../settings/SettingsWindow";
import { UIRegistry } from "../core/UIRegistry";
import { rateInMood, ratePlaying } from "../features/autoplay/AutoplayFeature";


describe("initGoampMenu", () => {
  let webampEl: HTMLDivElement;

  beforeEach(() => {
    // Create a minimal Webamp container
    webampEl = document.createElement("div");
    webampEl.id = "webamp";
    document.body.appendChild(webampEl);

    const inner = document.createElement("div");
    inner.className = "webamp-inner";
    webampEl.appendChild(inner);
  });

  afterEach(() => {
    webampEl.remove();
    document.getElementById("goamp-context-menu")?.remove();
  });

  it("creates context menu on right-click within webamp", () => {
    initGoampMenu({} as any);

    const inner = webampEl.querySelector(".webamp-inner")!;
    const event = new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 });
    inner.dispatchEvent(event);

    const menu = document.getElementById("goamp-context-menu");
    expect(menu).not.toBeNull();
  });

  it("menu contains expected items", () => {
    initGoampMenu({} as any);

    const inner = webampEl.querySelector(".webamp-inner")!;
    inner.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 }));

    const menu = document.getElementById("goamp-context-menu")!;
    const labels = Array.from(menu.querySelectorAll("div > span:first-child")).map((el) => el.textContent);

    expect(labels).toContain("Search");
    expect(labels).toContain("Playlists");
    expect(labels).toContain("Settings…");
    // Switches and settings tabs moved into the Settings window.
    for (const gone of ["Audio Devices", "Scrobbling", "YouTube Settings", "On-Top", "To-Bottom", "Seed downloads (P2P)", "Genres"]) {
      expect(labels).not.toContain(gone);
    }
  });

  it("shows visualizer presets only while the visualizer is open", () => {
    const labelsWith = (open: boolean) => {
      document.getElementById("goamp-context-menu")?.remove();
      initGoampMenu({ store: { getState: () => ({ windows: { genWindows: { milkdrop: { open } } } }) } } as any);
      webampEl.querySelector(".webamp-inner")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 }));
      return Array.from(document.querySelectorAll("#goamp-context-menu div > span:first-child")).map((el) => el.textContent);
    };
    expect(labelsWith(false)).not.toContain("Visualizer Presets");
    expect(labelsWith(true)).toContain("Visualizer Presets");
  });

  it("the shortcut shown in the menu works from the keyboard", () => {
    initGoampMenu({} as any);
    vi.mocked(toggleSearchOverlay).mockClear();
    document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyY", ctrlKey: true, cancelable: true }));
    expect(toggleSearchOverlay).toHaveBeenCalledOnce();
  });

  it("every listed shortcut is unique", () => {
    const keys = shortcutCommands().map((c) => c.shortcut);
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("settings entries open the matching Settings tab", () => {
    const run = (label: string) => shortcutCommands().find((c) => c.label === label)!.action();
    run("Scrobbling");
    run("YouTube Settings");
    run("Audio Devices");
    run("Settings…");
    expect(vi.mocked(toggleSettings).mock.calls).toEqual([["scrobbling"], ["youtube"], ["audio"], []]);
  });

  it("the title-bar menu button opens the GOAMP menu", () => {
    const option = document.createElement("div");
    option.id = "option-context";
    webampEl.appendChild(option);
    initGoampMenu({} as any);

    option.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(document.getElementById("goamp-context-menu")).not.toBeNull();

    option.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(document.getElementById("goamp-context-menu")).toBeNull();
  });

  it("groups the menu into labelled sections", () => {
    initGoampMenu({} as any);
    webampEl.querySelector(".webamp-inner")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 })
    );
    const sections = Array.from(document.querySelectorAll("#goamp-context-menu .goamp-menu-section")).map(
      (el) => el.textContent
    );
    expect(sections).toEqual(["Listen", "Files", "View"]);
  });

  it("clicking menu item triggers action", () => {
    initGoampMenu({} as any);

    const inner = webampEl.querySelector(".webamp-inner")!;
    inner.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 }));

    const menu = document.getElementById("goamp-context-menu")!;
    const rows = menu.querySelectorAll("div[style*='cursor: pointer']");

    // Find "Search" row and click it
    for (const row of rows) {
      const label = row.querySelector("span");
      if (label?.textContent === "Search") {
        row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        break;
      }
    }

    expect(toggleSearchOverlay).toHaveBeenCalled();
  });

  it("renders a folder glyph on the Open Folder built-in", () => {
    initGoampMenu({} as any);
    webampEl.querySelector(".webamp-inner")!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 })
    );
    const menu = document.getElementById("goamp-context-menu")!;
    const row = Array.from(menu.querySelectorAll("div[style*='cursor: pointer']")).find(
      (r) => r.querySelector("span")?.textContent === "Open Folder"
    )!;
    expect(row.querySelector("svg")).not.toBeNull();
  });

  it("closes menu on Escape key", () => {
    initGoampMenu({} as any);

    const inner = webampEl.querySelector(".webamp-inner")!;
    inner.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 }));
    expect(document.getElementById("goamp-context-menu")).not.toBeNull();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.getElementById("goamp-context-menu")).toBeNull();
  });

  it("leaves a GOAMP window's own menu alone, and falls back to the GOAMP menu", () => {
    initGoampMenu({} as any);
    const body = document.createElement("div");
    body.className = "goamp-skin-body";
    const row = document.createElement("div");
    const plain = document.createElement("div");
    body.append(row, plain);
    webampEl.appendChild(body);
    const own = vi.fn((e: Event) => e.preventDefault());
    row.addEventListener("contextmenu", own);
    // Webamp's own menu listens higher up and must not open over ours.
    const webampMenu = vi.fn();
    webampEl.addEventListener("contextmenu", webampMenu);

    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(own).toHaveBeenCalledTimes(1);
    expect(document.getElementById("goamp-context-menu")).toBeNull();

    plain.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(document.getElementById("goamp-context-menu")).not.toBeNull();
    expect(webampMenu).not.toHaveBeenCalled();
  });

  it("does not show menu on right-click outside webamp", () => {
    initGoampMenu({} as any);

    const outsideEl = document.createElement("div");
    document.body.appendChild(outsideEl);

    outsideEl.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 }));

    const menu = document.getElementById("goamp-context-menu");
    expect(menu).toBeNull();

    outsideEl.remove();
  });
});

describe("buildSignalMenuItems", () => {
  it("rates the playing track the way the keys do, or in the chosen mood only", () => {
    const [like, no] = buildSignalMenuItems();
    expect([like.label, like.shortcut, no.label, no.shortcut]).toEqual(["I like it", "L", "Not for me", "D"]);
    const choose = (label: string) =>
      [...document.querySelectorAll<HTMLElement>("body > div > div")].find((x) => x.textContent === label)!.click();
    like.action();
    choose("Globally (all moods)");
    expect(ratePlaying).toHaveBeenCalledWith("l");
    no.action();
    choose("In Calm only");
    expect(rateInMood).toHaveBeenCalledWith("d", "calm");
    expect(ratePlaying).toHaveBeenCalledTimes(1);
  });
});

describe("buildDynamicMenuItems", () => {
  it("returns [] for a null registry", () => {
    expect(buildDynamicMenuItems(null)).toEqual([]);
  });

  it("returns [] when no items are registered", () => {
    expect(buildDynamicMenuItems(new UIRegistry())).toEqual([]);
  });

  it("maps registered items to MenuItem objects with a leading separator", () => {
    const r = new UIRegistry();
    r.registerMenuItem("Peers", () => {});
    r.registerMenuItem("Debug", () => {});

    const items = buildDynamicMenuItems(r);

    expect(items[0].separator).toBe(true);
    expect(items.slice(1).map((i) => i.label)).toEqual(["Peers", "Debug"]);
  });

  it("carries the registered icon name through to the MenuItem", () => {
    const r = new UIRegistry();
    r.registerMenuItem("Charts", () => {}, "charts");
    expect(buildDynamicMenuItems(r)[1].icon).toBe("charts");
  });

  it("renders an svg glyph for an icon-bearing item, none for a plain one", () => {
    const registry = new UIRegistry();
    registry.registerMenuItem("Charts", () => {}, "charts");
    registry.registerMenuItem("Plain", () => {});

    const webampEl = document.createElement("div");
    webampEl.id = "webamp";
    document.body.appendChild(webampEl);

    initGoampMenu({} as any, registry);
    webampEl.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 50, clientY: 50 })
    );

    const menu = document.getElementById("goamp-context-menu")!;
    const rowFor = (label: string) =>
      Array.from(menu.querySelectorAll("div[style*='cursor: pointer']")).find(
        (row) => row.querySelector("span")?.textContent === label
      )!;
    expect(rowFor("Charts").querySelector("svg")).not.toBeNull();
    expect(rowFor("Plain").querySelector("svg")).toBeNull();

    document.getElementById("goamp-context-menu")?.remove();
    webampEl.remove();
  });

  it("the returned action invokes the original handler", () => {
    const r = new UIRegistry();
    const handler = vi.fn();
    r.registerMenuItem("Peers", handler);

    buildDynamicMenuItems(r)[1].action();

    expect(handler).toHaveBeenCalledOnce();
  });

  it("reads live — items registered after a first call appear on the next", () => {
    const r = new UIRegistry();
    r.registerMenuItem("A", () => {});
    expect(buildDynamicMenuItems(r).slice(1)).toHaveLength(1);

    r.registerMenuItem("B", () => {});
    expect(buildDynamicMenuItems(r).slice(1)).toHaveLength(2);
  });

  it("hides Peers unless P2P seeding is on", () => {
    const r = new UIRegistry();
    r.registerMenuItem("Peers", () => {}, "peers");
    r.registerMenuItem("Charts", () => {}, "charts");
    expect(buildDynamicMenuItems(r, { p2p: false }).map((i) => i.label)).toEqual(["", "Charts"]);
    expect(buildDynamicMenuItems(r, { p2p: true }).map((i) => i.label)).toEqual(["", "Peers", "Charts"]);
  });

  it("a registered item shows up in the live context menu", () => {
    const registry = new UIRegistry();
    const handler = vi.fn();
    registry.registerMenuItem("Peers", handler);

    const webampEl = document.createElement("div");
    webampEl.id = "webamp";
    document.body.appendChild(webampEl);

    initGoampMenu({} as any, registry);
    webampEl.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 50, clientY: 50 })
    );

    const menu = document.getElementById("goamp-context-menu")!;
    const labels = Array.from(menu.querySelectorAll("div > span:first-child")).map(
      (el) => el.textContent
    );
    expect(labels).toContain("Peers");

    document.getElementById("goamp-context-menu")?.remove();
    webampEl.remove();
  });
});

describe("mobile mode (isMobile() === true)", () => {
  // openspec android-app, "Desktop-only features are hidden".
  const DESKTOP_ONLY = ["Open Folder"];
  let webampEl: HTMLDivElement;

  beforeEach(() => {
    setMobileForTests(true);
    webampEl = document.createElement("div");
    webampEl.id = "webamp";
    document.body.appendChild(webampEl);
  });

  afterEach(() => {
    setMobileForTests(null);
    webampEl.remove();
    document.getElementById("goamp-context-menu")?.remove();
    closeSheet();
  });

  // A sheet from the bottom on a phone, a menu at the pointer elsewhere.
  function menuLabels(row = "#goamp-sheet .phone-row-text"): string[] {
    initGoampMenu({} as any);
    webampEl.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 }));
    return Array.from(document.querySelectorAll(row)).map(
      (el) => el.textContent ?? ""
    );
  }

  it("leaves desktop-only items out of the menu, not disabled", () => {
    const labels = menuLabels();
    for (const label of DESKTOP_ONLY) expect(labels).not.toContain(label);
    expect(labels).toContain("Open Files");
    expect(labels).toContain("Search");
    expect(labels).toContain("Skins");
  });

  it("drops their shortcuts too", () => {
    const keys = shortcutCommands().map((c) => c.label);
    expect(keys).not.toContain("Open Folder");
    expect(keys).not.toContain("Audio Devices");
    expect(keys).toContain("Open Files");
  });

  it("starts the Files group at the first item that is left", () => {
    menuLabels();
    const sections = Array.from(document.querySelectorAll("#goamp-sheet .phone-heading")).map(
      (el) => el.textContent
    );
    expect(sections).toEqual(expect.arrayContaining(["Listen", "Files", "View"]));
  });

  it("the desktop menu still has every item", () => {
    setMobileForTests(false);
    const labels = menuLabels("#goamp-context-menu [role^=menuitem] > span:first-child");
    for (const label of DESKTOP_ONLY) expect(labels).toContain(label);
  });

  it("forPlatform keeps everything on desktop", () => {
    const items = [{ label: "a", desktopOnly: true }, { label: "b" }];
    expect(forPlatform(items, false)).toHaveLength(2);
    expect(forPlatform(items, true).map((i) => i.label)).toEqual(["b"]);
  });
});
