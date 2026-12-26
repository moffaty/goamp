import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => false) }));
vi.mock("../onboarding/welcome", () => ({ showTaste: vi.fn(), playTasteRadio: vi.fn(async () => {}) }));
vi.mock("./FeatureFlagsPanel", () => ({ toggleFeatureFlagsPanel: vi.fn() }));
vi.mock("../webamp/window-layer", () => ({ isOnTop: vi.fn(() => true), setOnTop: vi.fn(), sendToBack: vi.fn(async () => {}) }));

import { invoke } from "@tauri-apps/api/core";
import { mountInterfaceSettings } from "./InterfaceSettings";
import { setOnTop, sendToBack } from "../webamp/window-layer";
import { showTaste } from "../onboarding/welcome";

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

  it("offers the language and the window layer", () => {
    mountInterfaceSettings(root)();
    expect(root.querySelector("#settings-lang")).not.toBeNull();
    expect(root.querySelector<HTMLInputElement>("#if-ontop")!.checked).toBe(true);
    root.querySelector<HTMLInputElement>("#if-ontop")!.click();
    expect(setOnTop).toHaveBeenCalledWith(false);
    root.querySelector<HTMLButtonElement>("#if-toback")!.click();
    expect(sendToBack).toHaveBeenCalled();
  });

  it("puts the choice of genres and artists first and says what is chosen", () => {
    const show = mountInterfaceSettings(root);
    show();
    expect(root.querySelector(".gr-section")!.id).toBe("if-taste-block");
    expect(root.querySelector<HTMLElement>("#if-chosen-acts")!.style.display).toBe("none");
    root.querySelector<HTMLButtonElement>("#if-choose")!.click();
    expect(showTaste).toHaveBeenCalledWith({ start: "genres" });
    localStorage.setItem("goamp:taste", JSON.stringify({ genres: [{ id: "g", en: "jazz" }], followed: [{ id: "a", mbid: "a", name: "A", names: [] }] }));
    show();
    expect(root.querySelector("#if-chosen")!.textContent).toBe("Genres: 1, artists: 1");
    root.querySelector<HTMLButtonElement>("#if-releases")!.click();
    expect(showTaste).toHaveBeenLastCalledWith({ start: "releases" });
    localStorage.removeItem("goamp:taste");
  });
});
