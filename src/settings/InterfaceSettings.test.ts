import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => false) }));
vi.mock("./GenrePanel", () => ({ toggleGenrePanel: vi.fn() }));
vi.mock("./FeatureFlagsPanel", () => ({ toggleFeatureFlagsPanel: vi.fn() }));
vi.mock("../webamp/window-layer", () => ({ isOnTop: vi.fn(() => true), setOnTop: vi.fn(), sendToBack: vi.fn(async () => {}) }));

import { invoke } from "@tauri-apps/api/core";
import { mountInterfaceSettings } from "./InterfaceSettings";
import { setOnTop, sendToBack } from "../webamp/window-layer";
import { toggleGenrePanel } from "./GenrePanel";

/** Presses a button of the question on screen. */
function answer(label: string) {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(".goamp-ask button")];
  buttons.find((b) => b.textContent === label)!.click();
}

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

  it("enables seeding only after consent", async () => {
    mountInterfaceSettings(root);
    const seed = root.querySelector<HTMLInputElement>("#if-seed")!;
    seed.click();
    answer("Cancel");
    await Promise.resolve();
    expect(seed.checked).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith("set_seed_enabled", expect.anything());
    seed.click();
    answer("Enable");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("set_seed_enabled", { enabled: true }));
    expect(seed.checked).toBe(true);
  });

  it("shares the taste only after consent", async () => {
    mountInterfaceSettings(root);
    const taste = root.querySelector<HTMLInputElement>("#if-taste")!;
    taste.click();
    answer("Cancel");
    await Promise.resolve();
    expect(taste.checked).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith("set_taste_sharing", expect.anything());
    taste.click();
    answer("Share");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("set_taste_sharing", { enabled: true }));
    expect(taste.checked).toBe(true);
  });
});
