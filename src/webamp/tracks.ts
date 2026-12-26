import { convertFileSrc } from "@tauri-apps/api/core";
import type { TrackMeta } from "../lib/tauri-ipc";

export interface WebampTrack {
  metaData: {
    artist: string;
    title: string;
  };
  url: string;
  duration: number;
}

export function toWebampTrack(meta: TrackMeta): WebampTrack {
  const url = convertFileSrc(meta.path);
  return {
    metaData: {
      artist: meta.artist ?? "",
      title: meta.title || (meta.path.split(/[\\/]/).pop() ?? ""),
    },
    url,
    duration: meta.duration,
  };
}

export function toWebampTracks(metas: TrackMeta[]): WebampTrack[] {
  return metas.map(toWebampTrack);
}
