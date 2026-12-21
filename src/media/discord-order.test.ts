import { describe, it, expect, vi } from "vitest";

const order: string[] = [];
let release: () => void = () => {};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string) => {
    if (cmd === "discord_set_activity") {
      return new Promise<void>((resolve) => {
        release = () => {
          order.push(cmd);
          resolve();
        };
      });
    }
    order.push(cmd);
    return Promise.resolve();
  },
}));

import { initDiscordPresence } from "./discord-presence";

describe("Discord presence order", () => {
  it("never lets a clear overtake the set it follows", async () => {
    let state: any = {
      media: { status: "PLAYING", timeElapsed: 0 },
      playlist: { currentTrack: 1 },
      tracks: { 1: { defaultName: "A - B", url: "x", duration: 100 } },
    };
    let changed = () => {};
    const store = {
      getState: () => state,
      subscribe: (f: () => void) => {
        changed = f;
        return () => {};
      },
    };
    localStorage.setItem("goamp:discord", "1");
    const stop = initDiscordPresence({ store } as any);
    changed();
    state = { ...state, media: { status: "PAUSED", timeElapsed: 1 } };
    changed();
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual([]);
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(["discord_set_activity", "discord_clear"]);
    stop();
    localStorage.removeItem("goamp:discord");
  });
});
