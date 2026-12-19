import { describe, it, expect, vi, beforeEach } from "vitest";

const mounts = vi.hoisted(() => ({
  scrobbling: { mount: vi.fn(), show: vi.fn() },
  youtube: { mount: vi.fn(), show: vi.fn() },
  audio: { mount: vi.fn(), show: vi.fn() },
}));

vi.mock("../scrobble/ScrobbleSettings", () => ({
  mountScrobbleSettings: (el: HTMLElement) => (mounts.scrobbling.mount(el), mounts.scrobbling.show),
}));
vi.mock("./GenrePanel", () => ({
  mountYouTubeSettings: (el: HTMLElement) => (mounts.youtube.mount(el), mounts.youtube.show),
}));
vi.mock("./AudioDevicePanel", () => ({
  mountAudioDevices: (el: HTMLElement) => (mounts.audio.mount(el), mounts.audio.show),
}));

async function fresh() {
  vi.resetModules();
  document.getElementById("settings-window")?.remove();
  return await import("./SettingsWindow");
}

const win = () => document.getElementById("settings-window")!;
const pane = (id: string) => document.getElementById(`settings-pane-${id}`)!;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Settings window", () => {
  it("opens on the asked tab and builds only that tab", async () => {
    const { openSettings } = await fresh();
    openSettings("youtube");
    expect(win().style.display).toBe("flex");
    expect(pane("youtube").hidden).toBe(false);
    expect(pane("scrobbling").hidden).toBe(true);
    expect(mounts.youtube.mount).toHaveBeenCalledWith(pane("youtube"));
    expect(mounts.scrobbling.mount).not.toHaveBeenCalled();
    expect(mounts.audio.mount).not.toHaveBeenCalled();
    expect(document.getElementById("settings-tab-youtube")!.getAttribute("aria-selected")).toBe("true");
  });

  it("switches tabs, builds each once and refreshes it every time it shows", async () => {
    const { openSettings } = await fresh();
    openSettings("scrobbling");
    document.getElementById("settings-tab-audio")!.click();
    document.getElementById("settings-tab-scrobbling")!.click();
    expect(mounts.scrobbling.mount).toHaveBeenCalledTimes(1);
    expect(mounts.scrobbling.show).toHaveBeenCalledTimes(2);
    expect(mounts.audio.show).toHaveBeenCalledTimes(1);
    expect(pane("audio").hidden).toBe(true);
  });

  it("the same menu entry closes it, another one switches the tab", async () => {
    const { toggleSettings } = await fresh();
    toggleSettings("scrobbling");
    toggleSettings("audio");
    expect(win().style.display).toBe("flex");
    expect(pane("audio").hidden).toBe(false);
    toggleSettings("audio");
    expect(win().style.display).toBe("none");
  });

  it("closes from its close button and reopens", async () => {
    const { toggleSettings } = await fresh();
    toggleSettings("scrobbling");
    document.getElementById("settings-close")!.click();
    expect(win().style.display).toBe("none");
    toggleSettings("scrobbling");
    expect(win().style.display).toBe("flex");
  });
});
