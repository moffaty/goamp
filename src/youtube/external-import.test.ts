import { describe, it, expect, vi } from "vitest";
import { isExternalPlaylist, pickMatch, importExternalPlaylist } from "./external-import";
import type { YoutubeResult } from "./youtube-service";

const yt = (id: string, duration: number): YoutubeResult => ({ id, title: id, channel: "c", duration, thumbnail: "", source: "youtube", webpage_url: "", genre: "" });

describe("Spotify and Yandex Music import", () => {
  it("recognises playlist links", () => {
    expect(isExternalPlaylist("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=x")).toBe(true);
    expect(isExternalPlaylist("https://open.spotify.com/intl-ru/album/4aawyAB9vmqN3uQ7FjRGTy")).toBe(true);
    expect(isExternalPlaylist("https://music.yandex.ru/users/music-blog/playlists/2246")).toBe(true);
    expect(isExternalPlaylist("https://www.youtube.com/playlist?list=PL123")).toBe(false);
  });

  it("takes the result of about the same length, not the first one", () => {
    expect(pickMatch({ artist: "a", title: "t", duration: 200 }, [yt("long", 3600), yt("ok", 205)])?.id).toBe("ok");
    expect(pickMatch({ artist: "a", title: "t", duration: 200 }, [yt("long", 3600)])).toBeNull();
    expect(pickMatch({ artist: "a", title: "t", duration: 0 }, [yt("first", 3600)])?.id).toBe("first");
  });

  it("saves the matches in order and lists what was not found", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const progress = vi.fn();
    const r = await importExternalPlaylist("u", progress, {
      fetchList: async () => ({ name: "Mix", service: "spotify", tracks: [
        { artist: "A", title: "One", duration: 200 },
        { artist: "B", title: "Two", duration: 180 },
        { artist: "C", title: "Three", duration: 240 },
      ] }),
      search: async (q) => (q.includes("Two") ? [yt("x", 999)] : [yt(q, q.includes("One") ? 201 : 239)]),
      save,
    });
    expect(r).toMatchObject({ name: "Mix (Spotify)", added: 2 });
    expect(r.missing.map((m) => m.title)).toEqual(["Two"]);
    expect(save.mock.calls[0][1].map((m: any) => m.track.title)).toEqual(["One", "Three"]);
    expect(progress).toHaveBeenLastCalledWith({ done: 3, total: 3 });
  });
});
