import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { openUrl, mockScrobble } = vi.hoisted(() => ({
  openUrl: vi.fn().mockResolvedValue(undefined),
  mockScrobble: {
    lastfmSaveSettings: vi.fn(),
    lastfmSetup: vi.fn(),
    lastfmBeginAuth: vi.fn(),
    lastfmFinishAuth: vi.fn(),
    lastfmLogout: vi.fn(),
    lastfmGetStatus: vi.fn(),
    listenbrainzSaveToken: vi.fn(),
    listenbrainzGetStatus: vi.fn(),
    listenbrainzLogout: vi.fn(),
    getStatus: vi.fn(),
    flushQueue: vi.fn(),
  },
}));

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("../services/index", () => ({ scrobble: mockScrobble }));

import { mountScrobbleSettings, LASTFM_POLL_MS, LASTFM_POLL_LIMIT_MS } from "./ScrobbleSettings";

let root: HTMLDivElement;

function setup(over: Partial<{ builtin_key: boolean; custom_key: boolean; user: string | null }> = {}) {
  mockScrobble.lastfmSetup.mockResolvedValue({ builtin_key: true, custom_key: false, user: null, ...over });
}

async function mount() {
  const show = mountScrobbleSettings(root);
  show();
  await vi.waitFor(() => expect(mockScrobble.getStatus).toHaveBeenCalled());
  await flush();
}

async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

beforeEach(() => {
  vi.clearAllMocks();
  setup();
  mockScrobble.lastfmSaveSettings.mockResolvedValue(undefined);
  mockScrobble.lastfmLogout.mockResolvedValue(undefined);
  mockScrobble.listenbrainzGetStatus.mockResolvedValue(null);
  mockScrobble.getStatus.mockResolvedValue({ lastfm: false, listenbrainz: false, queue_count: 0 });
  mockScrobble.lastfmBeginAuth.mockResolvedValue({ token: "t1", url: "https://www.last.fm/api/auth/?api_key=k&token=t1" });
  root = document.createElement("div");
  document.body.appendChild(root);
});

afterEach(() => {
  vi.useRealTimers();
  root.remove();
  localStorage.clear();
});

describe("Scrobbling settings tab", () => {
  it("offers one Connect button and hides the key fields", async () => {
    await mount();
    expect($<HTMLButtonElement>("lastfm-connect").disabled).toBe(false);
    expect($<HTMLDetailsElement>("lastfm-own-key").open).toBe(false);
    expect($<HTMLInputElement>("scrobble-secret").type).toBe("password");
    expect($("lastfm-status-badge").textContent).toBe("Not connected");
  });

  it("connects through the browser and polls until Last.fm allows it", async () => {
    vi.useFakeTimers();
    mockScrobble.lastfmFinishAuth
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ name: "rj", key: "sk" });
    await mount();

    $("lastfm-connect").click();
    await flush();
    expect(openUrl).toHaveBeenCalledWith("https://www.last.fm/api/auth/?api_key=k&token=t1");
    expect($<HTMLButtonElement>("lastfm-connect").disabled).toBe(true);
    expect($("lastfm-cancel").style.display).not.toBe("none");

    await vi.advanceTimersByTimeAsync(LASTFM_POLL_MS);
    expect(mockScrobble.lastfmFinishAuth).toHaveBeenCalledTimes(1);
    expect($("lastfm-msg").textContent).toContain("Allow GOAMP");

    setup({ user: "rj" });
    await vi.advanceTimersByTimeAsync(LASTFM_POLL_MS);
    expect(mockScrobble.lastfmFinishAuth).toHaveBeenCalledWith("t1");
    expect($("lastfm-msg").textContent).toBe("Connected as rj");
    expect(localStorage.getItem("goamp_lastfm_enabled")).toBe("1");
    await vi.waitFor(() => expect($("lastfm-status-badge").textContent).toBe("rj"));
    expect($("lastfm-logout").style.display).not.toBe("none");
  });

  it("stops polling when the user cancels", async () => {
    vi.useFakeTimers();
    mockScrobble.lastfmFinishAuth.mockResolvedValue(null);
    await mount();

    $("lastfm-connect").click();
    await flush();
    $("lastfm-cancel").click();
    await vi.advanceTimersByTimeAsync(LASTFM_POLL_MS * 3);
    expect(mockScrobble.lastfmFinishAuth).not.toHaveBeenCalled();
    expect($<HTMLButtonElement>("lastfm-connect").disabled).toBe(false);
    expect($("lastfm-msg").textContent).toBe("Cancelled");
  });

  it("gives up after the time limit", async () => {
    vi.useFakeTimers();
    mockScrobble.lastfmFinishAuth.mockResolvedValue(null);
    await mount();

    $("lastfm-connect").click();
    await flush();
    await vi.advanceTimersByTimeAsync(LASTFM_POLL_LIMIT_MS + LASTFM_POLL_MS);
    expect($("lastfm-msg").textContent).toContain("Timed out");
    const calls = mockScrobble.lastfmFinishAuth.mock.calls.length;
    await vi.advanceTimersByTimeAsync(LASTFM_POLL_MS * 3);
    expect(mockScrobble.lastfmFinishAuth.mock.calls.length).toBe(calls);
  });

  it("reports a Last.fm error instead of polling forever", async () => {
    vi.useFakeTimers();
    mockScrobble.lastfmFinishAuth.mockRejectedValue("Last.fm: Token has expired");
    await mount();

    $("lastfm-connect").click();
    await flush();
    await vi.advanceTimersByTimeAsync(LASTFM_POLL_MS);
    expect($("lastfm-msg").textContent).toBe("Sign-in failed: Last.fm: Token has expired");
    await vi.advanceTimersByTimeAsync(LASTFM_POLL_MS * 3);
    expect(mockScrobble.lastfmFinishAuth).toHaveBeenCalledTimes(1);
  });

  it("points to ListenBrainz when this build has no Last.fm key", async () => {
    setup({ builtin_key: false });
    await mount();
    expect($<HTMLButtonElement>("lastfm-connect").disabled).toBe(true);
    expect($<HTMLDetailsElement>("lastfm-own-key").open).toBe(false);
    expect($("lastfm-msg").textContent).toContain("ListenBrainz above works for free");
  });

  it("saves the user's own keys", async () => {
    await mount();
    $<HTMLInputElement>("scrobble-api-key").value = "mykey";
    $<HTMLInputElement>("scrobble-secret").value = "mysecret";
    $("scrobble-save-keys").click();
    await vi.waitFor(() => expect(mockScrobble.lastfmSaveSettings).toHaveBeenCalledWith("mykey", "mysecret"));
  });

  it("disconnects", async () => {
    setup({ user: "rj" });
    localStorage.setItem("goamp_lastfm_enabled", "1");
    await mount();
    expect($("lastfm-connect").style.display).toBe("none");

    setup({ user: null });
    $("lastfm-logout").click();
    await vi.waitFor(() => expect(mockScrobble.lastfmLogout).toHaveBeenCalled());
    await vi.waitFor(() => expect($("lastfm-status-badge").textContent).toBe("Not connected"));
    expect(localStorage.getItem("goamp_lastfm_enabled")).toBeNull();
  });
});
