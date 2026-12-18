import type Webamp from "webamp";
import { escapeHtml } from "../lib/ui-utils";
import { retroPanel, setTone, errorText } from "../webamp/retro-ui";
import { retroIcon } from "../webamp/retro";

let panel: HTMLElement | null = null;
let webampRef: Webamp | null = null;

export function initAudioDevicePanel(webamp: Webamp) {
  webampRef = webamp;
}

export function toggleAudioDevicePanel() {
  if (panel) {
    closePanel();
  } else {
    openPanel();
  }
}

async function openPanel() {
  if (panel) return;

  const win = retroPanel({
    id: "audio-device-overlay",
    title: "Audio output",
    width: 320,
    onClose: closePanel,
    closeId: "ad-close-btn",
    closeLabel: "Close Audio Output",
    bodyClass: "gr-body--flush",
  });
  panel = win.panel;
  win.body.innerHTML = `
    <div style="padding:8px">
      <div id="ad-devices" class="gr-list" style="max-height:50vh"></div>
    </div>
    <div id="ad-status" class="gr-status">Pick an output device</div>
  `;

  document.body.appendChild(panel);
  panel.style.display = "flex";
  document.addEventListener("keydown", panelKeyHandler);

  await renderDevices();
}

function panelKeyHandler(e: KeyboardEvent) {
  if (e.key === "Escape") closePanel();
}

function closePanel() {
  if (panel) {
    document.removeEventListener("keydown", panelKeyHandler);
    panel.remove();
    panel = null;
  }
}

async function renderDevices() {
  const container = document.getElementById("ad-devices");
  const status = document.getElementById("ad-status");
  if (!container) return;

  try {
    // Must request audio permission first — without it, enumerateDevices()
    // returns only "default" with empty labels and obfuscated IDs
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      // Permission denied or no mic — still try to enumerate (may get limited list)
    }

    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter((d) => d.kind === "audiooutput");
    const currentId = localStorage.getItem("goamp_audio_device_id") || "default";

    container.innerHTML = "";

    if (outputs.length === 0) {
      container.innerHTML = `<div class="gr-empty">No output devices found</div>`;
      return;
    }

    for (const device of outputs) {
      const isActive = device.deviceId === currentId ||
        (currentId === "default" && device.deviceId === "");
      const row = document.createElement("div");
      row.className = `gr-row ad-row${isActive ? " is-active" : ""}`;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(isActive));
      row.innerHTML = `
        <span class="gr-icon" style="visibility:${isActive ? "visible" : "hidden"}">${retroIcon("play")}</span>
        <span class="gr-row-title">${escapeHtml(device.label || "Default device")}</span>
      `;

      row.addEventListener("click", async () => {
        const success = await setAudioDevice(device.deviceId);
        if (success) {
          localStorage.setItem("goamp_audio_device_id", device.deviceId);
          await renderDevices();
          setTone(status, `Playing through ${device.label || "the default device"}`, "ok");
        } else {
          setTone(status, "Could not switch the device", "error");
        }
      });

      container.appendChild(row);
    }

    setTone(status, `${outputs.length} ${outputs.length === 1 ? "device" : "devices"}`, "muted");
  } catch (e) {
    container.innerHTML = `<div class="gr-msg gr-tone-error" style="padding:8px">${escapeHtml(`Error: ${errorText(e)}`)}</div>`;
  }
}

async function setAudioDevice(deviceId: string): Promise<boolean> {
  try {
    // Find all audio/video elements and set their sink
    const mediaElements = document.querySelectorAll("audio, video");
    for (const el of mediaElements) {
      const mediaEl = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
      if (mediaEl.setSinkId) {
        await mediaEl.setSinkId(deviceId);
      }
    }

    // Also try to find Webamp's internal audio context
    if (webampRef) {
      const store = (webampRef as any).store;
      if (store) {
        const state = store.getState();
        const media = state?.media;
        // Webamp uses an audio element internally
        const audioEl = (media as any)?._audio || document.querySelector("#webamp audio");
        if (audioEl && (audioEl as any).setSinkId) {
          await (audioEl as any).setSinkId(deviceId);
        }
      }
    }

    return true;
  } catch (e) {
    console.error("[GOAMP] Failed to set audio device:", e);
    return false;
  }
}

// Restore saved device on startup
export async function restoreAudioDevice() {
  const deviceId = localStorage.getItem("goamp_audio_device_id");
  if (deviceId && deviceId !== "default") {
    // Wait a bit for Webamp to create its audio element
    setTimeout(() => setAudioDevice(deviceId), 2000);
  }
}
