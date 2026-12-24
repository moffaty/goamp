// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { invoke } from "@tauri-apps/api/core";
import {
  checkForUpdates,
  pendingUpdateVersion,
  showUpdateWindow,
  _resetUpdateForTests,
  UPDATE_ID,
} from "./UpdateNotification";

const flush = () => new Promise((r) => setTimeout(r, 0));
const $ = (id: string) => document.getElementById(id);

function fakeUpdate(over: Record<string, unknown> = {}) {
  const order: string[] = [];
  const update = {
    version: "0.1.2",
    currentVersion: "0.1.1",
    download: vi.fn(async (cb: (e: any) => void) => {
      order.push("download");
      cb({ event: "Started", data: { contentLength: 200 } });
      cb({ event: "Progress", data: { chunkLength: 100 } });
      cb({ event: "Finished" });
    }),
    install: vi.fn(async () => {
      order.push("install");
    }),
    ...over,
  };
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    order.push(cmd);
    return undefined as never;
  });
  vi.mocked(relaunch).mockImplementation(async () => {
    order.push("relaunch");
  });
  vi.mocked(check).mockResolvedValue(update as any);
  return { update, order };
}

describe("UpdateNotification", () => {
  beforeEach(() => {
    _resetUpdateForTests();
    vi.clearAllMocks();
  });
  afterEach(() => _resetUpdateForTests());

  it("does nothing when no update is available", async () => {
    vi.mocked(check).mockResolvedValue(null as any);
    await checkForUpdates();
    expect($(UPDATE_ID)).toBeNull();
    expect(pendingUpdateVersion()).toBeNull();
  });

  it("stays quiet when the check fails", async () => {
    vi.mocked(check).mockRejectedValue(new Error("offline"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await checkForUpdates();
    expect($(UPDATE_ID)).toBeNull();
    warn.mockRestore();
  });

  it("opens a window with both versions and an update button", async () => {
    fakeUpdate();
    await checkForUpdates();
    const win = $(UPDATE_ID)!;
    expect(win.style.display).toBe("flex");
    expect($("update-text")!.textContent).toBe("GOAMP 0.1.2 is ready");
    expect(win.textContent).toContain("You have 0.1.1");
    expect($("update-install")!.textContent).toBe("Update and restart");
    expect(pendingUpdateVersion()).toBe("0.1.2");
  });

  it("Later hides the window and the menu can bring it back", async () => {
    fakeUpdate();
    await checkForUpdates();
    $("update-dismiss")!.click();
    expect($(UPDATE_ID)!.style.display).toBe("none");
    expect(pendingUpdateVersion()).toBe("0.1.2");
    showUpdateWindow();
    expect($(UPDATE_ID)!.style.display).toBe("flex");
  });

  it("downloads, stops the node, installs and restarts, in that order", async () => {
    const { order } = fakeUpdate();
    await checkForUpdates();
    $("update-install")!.click();
    await flush();
    await flush();
    expect(order).toEqual(["download", "node_stop", "install", "relaunch"]);
    expect($("update-msg")!.textContent).toBe("Restarting");
    expect(pendingUpdateVersion()).toBeNull();
  });

  it("shows the download percentage", async () => {
    let progress!: (e: any) => void;
    let finish!: () => void;
    fakeUpdate({
      download: vi.fn(
        (cb: (e: any) => void) =>
          new Promise<void>((r) => {
            progress = cb;
            finish = r;
          }),
      ),
    });
    await checkForUpdates();
    $("update-install")!.click();
    await flush();
    progress({ event: "Started", data: { contentLength: 400 } });
    progress({ event: "Progress", data: { chunkLength: 100 } });
    expect($("update-msg")!.textContent).toBe("Downloading 25%");
    expect(($("update-install") as HTMLButtonElement).disabled).toBe(true);
    finish();
  });

  it("reports a failed update and lets the user try again", async () => {
    fakeUpdate({ install: vi.fn(async () => Promise.reject(new Error("Error: disk full"))) });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await checkForUpdates();
    $("update-install")!.click();
    await flush();
    await flush();
    expect($("update-msg")!.textContent).toBe("Update failed: Not enough space on the disk");
    expect(($("update-install") as HTMLButtonElement).disabled).toBe(false);
    expect(pendingUpdateVersion()).toBe("0.1.2");
    err.mockRestore();
  });
});
