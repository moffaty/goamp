import { invoke } from "@tauri-apps/api/core";

export type SearchSource = "youtube" | "soundcloud" | "audius";

export const SEARCH_SOURCES: Record<SearchSource, string> = {
  youtube: "YouTube",
  soundcloud: "SoundCloud",
  audius: "Audius",
};

/** Where an Audius track plays from. The address does not expire. */
export function audiusStreamUrl(id: string): string {
  return `https://api.audius.co/v1/tracks/${encodeURIComponent(id)}/stream?app_name=GOAMP`;
}

export interface YoutubeResult {
  id: string;
  title: string;
  channel: string;
  duration: number;
  thumbnail: string;
  source: string;
  webpage_url: string;
  genre: string;
}

export async function searchYoutube(
  query: string,
  limit?: number,
  source?: SearchSource,
): Promise<YoutubeResult[]> {
  return invoke("search_youtube", {
    query,
    limit: limit ?? null,
    source: source ?? null,
  });
}

/** Import a whole album/set/playlist by URL (SoundCloud set, YouTube playlist, …). */
export async function importPlaylist(url: string): Promise<YoutubeResult[]> {
  return invoke("import_playlist", { url });
}

/** Stable cross-peer P2P content id: `youtube:<id>` / `soundcloud:<webpageUrl>`. */
export function contentId(item: YoutubeResult): string {
  const native = item.source === "youtube" ? item.id : item.webpage_url || item.id;
  return `${item.source}:${native}`;
}

/** Download a track to the OS Downloads folder as `Artist - Title.ext`; returns the path.
 *  Also seeds it to the P2P network under its content id. */
export async function downloadTrack(item: YoutubeResult): Promise<string> {
  const url = item.source === "youtube" ? item.id : item.webpage_url || item.id;
  return invoke("download_track", {
    url,
    title: item.title,
    artist: item.channel,
    trackId: contentId(item),
  });
}

/** Android: copy a downloaded track from GOAMP's storage into the shared
 *  Music/GOAMP folder; returns where it went. */
export async function exportToMusic(path: string): Promise<string> {
  return invoke("export_to_music", { path });
}

/** The saved playlist downloads go to on the phone, GOAMP's offline library. */
export const DOWNLOADS_PLAYLIST = "Downloads";

/**
 * True if the string is a web link rather than a search query. A link is
 * loaded through yt-dlp as is: one track, an album, a set or a playlist from
 * YouTube, SoundCloud, Bandcamp or any other site yt-dlp knows.
 */
export function isLinkUrl(s: string): boolean {
  return /^https?:\/\/\S+$/i.test(s.trim());
}

export async function extractAudio(videoId: string): Promise<string> {
  return invoke("extract_audio", { videoId });
}

export async function extractAudioUrl(url: string): Promise<string> {
  return invoke("extract_audio_url", { url });
}

// Note: `extract_audio_stream_url` (Rust) is still registered — it is called
// internally by the `goampaudio://` protocol handler. No frontend wrapper is
// needed: the webview's <audio> element loads the protocol URL directly.
