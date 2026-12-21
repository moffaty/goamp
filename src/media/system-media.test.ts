import { describe, it, expect } from "vitest";
import { coverFor, nowPlayingOf, isSeek } from "./system-media";

describe("system media panel", () => {
  it("uses the YouTube thumbnail as the cover", () => {
    expect(coverFor("http://goampaudio.localhost/stream/dQw4w9WgXcQ")).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    expect(coverFor("file:///cache/dQw4w9WgXcQ.opus")).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    expect(coverFor("file:///music/a.mp3")).toBeNull();
  });

  it("describes a playlist entry", () => {
    expect(nowPlayingOf({ url: "file:///m/a.mp3", artist: "Kino", title: "Gruppa krovi", album: "", duration: 285 })).toEqual({
      title: "Gruppa krovi", artist: "Kino", album: null, coverUrl: null, durationSecs: 285,
    });
  });

  it("falls back to the file name and skips an unknown length", () => {
    const n = nowPlayingOf({ url: "file:///m/song.mp3", duration: null })!;
    expect(n.title).toBe("song.mp3");
    expect(n.durationSecs).toBeNull();
  });

  it("splits an untagged Artist - Title name", () => {
    expect(nowPlayingOf({ url: "x", defaultName: "Кино - Группа крови" })).toMatchObject({ artist: "Кино", title: "Группа крови" });
  });

  it("tells a seek from normal playback", () => {
    expect(isSeek(10, 11, 1000)).toBe(false);
    expect(isSeek(10, 60, 1000)).toBe(true);
    expect(isSeek(60, 5, 1000)).toBe(true);
  });
});
