import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const off = { internet: false, share: "none", upload: 5, on_play: false };
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args?: { choices: unknown }) =>
    command === "p2p_choices" ? { internet: false, share: "none", upload: 5, on_play: false } : command === "p2p_choose" ? args!.choices : false),
}));

import { invoke } from "@tauri-apps/api/core";
import { mountDataSettings } from "./DataSettings";

/** Presses a button of the question on screen. */
function answer(label: string) {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(".goamp-ask button")];
  buttons.find((b) => b.textContent === label)!.click();
}

describe("Data settings", () => {
  let root: HTMLDivElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    vi.mocked(invoke).mockClear();
  });
  afterEach(() => root.remove());

  it("looks for others over the internet only after consent", async () => {
    mountDataSettings(root);
    const internet = root.querySelector<HTMLInputElement>("#if-internet")!;
    internet.click();
    answer("Cancel");
    await Promise.resolve();
    expect(internet.checked).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith("p2p_choose", expect.anything());
    internet.click();
    answer("Turn on");
    await vi.waitFor(() => expect(internet.checked).toBe(true));
    expect(invoke).toHaveBeenCalledWith("p2p_choose", { choices: { ...off, internet: true } });
  });

  it("shares the taste only after consent", async () => {
    mountDataSettings(root);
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
