declare module "butterchurn" {
  const butterchurn: any;
  export default butterchurn;
}

declare module "butterchurn-presets" {
  const presets: Record<string, unknown>;
  export default presets;
}

declare module "butterchurn-presets/lib/butterchurnPresets.min.js" {
  const mod: any;
  export default mod;
}

declare module "butterchurn-presets/lib/butterchurnPresetsExtra.min.js" {
  const mod: any;
  export default mod;
}

declare module "butterchurn-presets/lib/butterchurnPresetsExtra2.min.js" {
  const mod: any;
  export default mod;
}

declare module "butterchurn-presets/lib/butterchurnPresetsNonMinimal.min.js" {
  const mod: any;
  export default mod;
}

declare module "butterchurn-presets/lib/butterchurnPresetsMinimal.min.js" {
  const mod: any;
  export default mod;
}

declare module "webamp" {
  interface TrackInfo {
    metaData?: {
      artist?: string;
      title?: string;
    };
    url: string;
    duration?: number;
  }

  interface WebampOptions {
    initialTracks?: TrackInfo[];
    initialSkin?: { url: string };
    availableSkins?: Array<{ url: string; name: string }>;
    enableHotkeys?: boolean;
    windowLayout?: Record<string, unknown>;
    __butterchurnOptions?: {
      importButterchurn: () => Promise<unknown>;
      getPresets: () => Promise<
        Array<{ name: string; butterchurnPresetObject: unknown }>
      >;
      butterchurnOpen?: boolean;
    };
  }

  export default class Webamp {
    constructor(options?: WebampOptions);
    renderWhenReady(container: HTMLElement): Promise<void>;
    setTracksToPlay(tracks: TrackInfo[]): void;
    appendTracks(tracks: TrackInfo[]): void;
    play(): void;
    pause(): void;
    stop(): void;
    nextTrack(): void;
    previousTrack(): void;
    seekForward(seconds: number): void;
    seekBackward(seconds: number): void;
    setSkinFromUrl(url: string): void;
    onTrackDidChange(
      callback: (track: TrackInfo | null) => void,
    ): () => void;
    onWillClose(callback: (cancel: () => void) => void): () => void;
    onClose(callback: () => void): () => void;
    onMinimize(callback: () => void): () => void;
    getMediaStatus(): string;
    dispose(): void;
  }
}

declare module "*.json?url" {
  const url: string;
  export default url;
}
