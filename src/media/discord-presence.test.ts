import { describe, it, expect, beforeEach } from "vitest";
import { times, isDiscordEnabled, setDiscordEnabled } from "./discord-presence";

describe("Discord presence", () => {
  beforeEach(() => localStorage.clear());

  it("is off until the user turns it on", () => {
    expect(isDiscordEnabled()).toBe(false);
    setDiscordEnabled(true);
    expect(isDiscordEnabled()).toBe(true);
  });

  it("works out the start and end of the track for the bar", () => {
    expect(times(100_000, 30, 200)).toEqual({ startedMs: 70_000, endsMs: 270_000 });
    expect(times(100_000, 0, null)).toEqual({ startedMs: 100_000, endsMs: null });
  });
});
