import { describe, it, expect, afterEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

const ignore = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    // A maximized Windows window: its invisible frame starts at -9.
    outerPosition: () => Promise.resolve({ x: -9, y: -9 }),
    innerPosition: () => Promise.resolve({ x: 0, y: 0 }),
    innerSize: () => Promise.resolve({ width: window.innerWidth, height: window.innerHeight }),
    listen: () => Promise.resolve(() => {}),
    setIgnoreCursorEvents: ignore,
  }),
}));

import { isAppContent, setupClickThrough } from "./window-drag";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("isAppContent — click-through classification", () => {
  it("null → not content (cursor over nothing)", () => {
    expect(isAppContent(null)).toBe(false);
  });

  it("body → not content (transparent → click-through)", () => {
    expect(isAppContent(document.body)).toBe(false);
  });

  it("documentElement → not content (transparent → click-through)", () => {
    expect(isAppContent(document.documentElement)).toBe(false);
  });

  it("#app container → not content (fills window, transparent gap)", () => {
    const app = document.createElement("div");
    app.id = "app";
    document.body.appendChild(app);
    expect(isAppContent(app)).toBe(false);
  });

  it("#webamp positioning root → not content (transparent gap)", () => {
    const webamp = document.createElement("div");
    webamp.id = "webamp";
    document.body.appendChild(webamp);
    expect(isAppContent(webamp)).toBe(false);
  });

  it("a real Webamp window → content (captures clicks)", () => {
    const mainWindow = document.createElement("div");
    mainWindow.id = "main-window";
    document.body.appendChild(mainWindow);
    expect(isAppContent(mainWindow)).toBe(true);
  });

  it("an overlay element → content (captures clicks)", () => {
    const overlay = document.createElement("div");
    overlay.id = "yt-search-overlay";
    document.body.appendChild(overlay);
    expect(isAppContent(overlay)).toBe(true);
  });

  it("a generic child element → content (captures clicks)", () => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    expect(isAppContent(div)).toBe(true);
  });
});

describe("setupClickThrough", () => {
  it("looks for windows right under the cursor in a maximized window", async () => {
    vi.mocked(invoke).mockResolvedValue([300, 40]);
    const at = vi.fn(() => null);
    document.elementFromPoint = at as never;
    const stop = setupClickThrough();
    await vi.waitFor(() => expect(at).toHaveBeenCalled());
    stop();
    expect(at).toHaveBeenCalledWith(300, 40);
    expect(ignore).toHaveBeenCalledWith(true);
  });
});
