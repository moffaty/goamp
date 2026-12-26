import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => false) }));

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

  it("enables seeding only after consent", async () => {
    mountDataSettings(root);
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
