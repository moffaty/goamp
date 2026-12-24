import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => false) }));
vi.mock("./GenrePanel", () => ({ toggleGenrePanel: vi.fn() }));
vi.mock("./FeatureFlagsPanel", () => ({ toggleFeatureFlagsPanel: vi.fn() }));
vi.mock("../webamp/window-layer", () => ({ isOnTop: vi.fn(() => true), setOnTop: vi.fn(), sendToBack: vi.fn(async () => {}) }));

import { invoke } from "@tauri-apps/api/core";
import { mountInterfaceSettings } from "./InterfaceSettings";
import { setOnTop, sendToBack } from "../webamp/window-layer";
import { toggleGenrePanel } from "./GenrePanel";

describe("Interface settings", () => {
  let root: HTMLDivElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    vi.mocked(invoke).mockClear();
  });
  afterEach(() => {
    root.remove();
    vi.unstubAllGlobals();
  });

  it("offers the language, the window layer, seeding and genres", () => {
    mountInterfaceSettings(root)();
    expect(root.querySelector("#settings-lang")).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>("#if-ontop")!.checked).toBe(true);
    root.querySelector<HTMLInputElement>("#if-ontop")!.click();
    expect(setOnTop).toHaveBeenCalledWith(false);
    root.querySelector<HTMLButtonElement>("#if-toback")!.click();
    expect(sendToBack).toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>("#if-genres")!.click();
    expect(toggleGenrePanel).toHaveBeenCalled();
  });

  it("enables seeding only after consent", () => {
    mountInterfaceSettings(root);
    const seed = root.querySelector<HTMLInputElement>("#if-seed")!;
    vi.stubGlobal("confirm", vi.fn(() => false));
    seed.click();
    expect(seed.checked).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith("set_seed_enabled", expect.anything());
    vi.stubGlobal("confirm", vi.fn(() => true));
    seed.click();
    expect(invoke).toHaveBeenCalledWith("set_seed_enabled", { enabled: true });
  });

  it("shares the taste only after consent", () => {
    mountInterfaceSettings(root);
    const taste = root.querySelector<HTMLInputElement>("#if-taste")!;
    vi.stubGlobal("confirm", vi.fn(() => false));
    taste.click();
    expect(taste.checked).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith("set_taste_sharing", expect.anything());
    vi.stubGlobal("confirm", vi.fn(() => true));
    taste.click();
    expect(invoke).toHaveBeenCalledWith("set_taste_sharing", { enabled: true });
  });
});
