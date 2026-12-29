import { describe, it, expect, vi } from "vitest";
import { isExternalPlaylist, importExternalPlaylist, findAll } from "./external-import";
import { findTrack, type FindDeps } from "./find-track";
import type { YoutubeResult } from "./youtube-service";

const yt = (title: string, duration: number, source = "youtube"): YoutubeResult =>
  ({ id: title, title, channel: "A", duration, thumbnail: "", source, webpage_url: `https://x/${title}`, genre: "" });
const found = (id: string) => ({ source: "youtube" as const, source_id: id, duration: 201, genre: "" });
const list = (...titles: string[]) => titles.map((title) => ({ artist: "A", title, duration: 200 }));

describe("Spotify, Yandex Music and VK import", () => {
  it("recognises playlist links", () => {
    for (const url of [
      "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=x",
      "https://open.spotify.com/intl-ru/album/4aawyAB9vmqN3uQ7FjRGTy",
      "https://music.yandex.ru/users/music-blog/playlists/2246",
      "https://vk.ru/audios1?section=all&z=audio_playlist1_22_abc9",
      "https://vk.com/music/playlist/-1_22",
      "https://m.vk.com/audio?act=audio_playlist1_22&access_hash=abc9",
    ]) expect(isExternalPlaylist(url), url).toBe(true);
    for (const url of ["https://www.youtube.com/playlist?list=PL123", "https://vk.com/audios1", "https://notvk.com/music/playlist/1_2"])
      expect(isExternalPlaylist(url), url).toBe(false);
  });

  it("saves every track in order, the missing ones too", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const progress = vi.fn();
    const r = await importExternalPlaylist("u", progress, {
      fetchList: async () => ({ name: "Mix", service: "vk", partial: true, tracks: list("One", "Two", "Three") }),
      find: async (t) => (t.title === "Two" ? null : found(t.title)),
      save,
    });
    expect(r).toMatchObject({ name: "Mix (VK)", added: 2, shown: 3 });
    expect(r.missing.map((m) => m.title)).toEqual(["Two"]);
    expect(save.mock.calls[0]![1].map((e: any) => [e.track.title, e.found?.source_id ?? null])).toEqual([["One", "One"], ["Two", null], ["Three", "Three"]]);
    expect(progress).toHaveBeenLastCalledWith({ done: 3, total: 3 });
  });

  it("makes no playlist when nothing was found", async () => {
    const save = vi.fn();
    const r = await importExternalPlaylist("u", () => {}, {
      fetchList: async () => ({ name: "Mix", service: "spotify", partial: false, tracks: list("One") }), find: async () => null, save,
    });
    expect(r.added).toBe(0);
    expect(save).not.toHaveBeenCalled();
  });

  it("says why when nothing could be asked", async () => {
    await expect(findAll(list("One"), () => {}, async () => { throw "timed out"; })).rejects.toBe("timed out");
  });
});

describe("finding a track", () => {
  const deps = (over: Partial<FindDeps>): FindDeps => ({
    library: async () => ({ total: 0, tracks: [] }), search: async () => [], download: async () => "/cache/x.m4a", network: async () => null, ...over,
  });
  const want = { artist: "A", title: "One", duration: 200 };

  it("asks the user's files before YouTube", async () => {
    const search = vi.fn();
    const r = await findTrack(want, deps({ search, library: async () => ({ total: 1, tracks: [{ path: "/m/one.mp3", title: "One", artist: "A", album: null, genre: null, duration: 201 } as any] }) }));
    expect(r).toMatchObject({ source: "local", source_id: "/m/one.mp3" });
    expect(search).not.toHaveBeenCalled();
  });

  it("asks SoundCloud when YouTube does not have it", async () => {
    const r = await findTrack(want, deps({ search: async (_q, s) => (s === "soundcloud" ? [yt("One", 200, s)] : [yt("Other", 200)]) }));
    expect(r).toMatchObject({ source: "local", source_id: "/cache/x.m4a" });
  });

  it("offers what only the network has, without taking it", async () => {
    const offer = { file: "f", artist: "A", title: "One", duration: 199, format: "mp3", size: 1, peers: 1 };
    const network = vi.fn(async () => offer);
    expect(await findTrack(want, deps({ network }))).toMatchObject({ source: "network", source_id: "", offer });
    // Another source is preferred, also when a site fails.
    expect(await findTrack(want, deps({ network, search: async () => [yt("One", 200)] }))).toMatchObject({ source: "youtube" });
    expect(await findTrack(want, deps({ network, search: async () => { throw "HTTP 503"; } }))).toMatchObject({ offer });
    // A broken network is not a reason to fail.
    expect(await findTrack(want, deps({ network: async () => { throw "the network is off"; } }))).toBeNull();
  });

  it("keeps an offered track without a source until the user agrees", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const offer = { file: "f", artist: "A", title: "One", duration: 199, format: "mp3", size: 1, peers: 1 };
    const r = await importExternalPlaylist("u", () => {}, {
      fetchList: async () => ({ name: "Mix", service: "vk", partial: false, tracks: list("One", "Two") }),
      find: async (t) => (t.title === "One" ? { source: "network", source_id: "", duration: 199, genre: "", offer } : null),
      save,
    });
    expect(r).toMatchObject({ added: 0, offers: [{ offer }] });
    expect(r.missing.map((m) => m.title)).toEqual(["Two"]);
    expect(save).toHaveBeenCalledOnce();
  });

  it("tells a failed search from a missing track", async () => {
    await expect(findTrack(want, deps({ search: async (_q, s) => { if (s === "youtube") throw "HTTP 503"; return []; } }))).rejects.toBe("HTTP 503");
    expect(await findTrack(want, deps({}))).toBeNull();
  });
});
