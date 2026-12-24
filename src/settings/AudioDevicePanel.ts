import type Webamp from "webamp";
import { escapeHtml } from "../lib/ui-utils";
import { setTone, showLoadError } from "../webamp/retro-ui";
import { retroIcon } from "../webamp/retro";
import { isLevelerEnabled, setLevelerEnabled } from "../audio/leveler";
import { CROSSFADE_CHOICES, getCrossfadeSeconds, setCrossfadeSeconds } from "../audio/crossfade";
import { getFinishTrack, setFinishTrack } from "../audio/sleep-timer";
import { isAutoplayEnabled, setAutoplayEnabled } from "../features/autoplay/AutoplayFeature";
import { t } from "../i18n";

let webampRef: Webamp | null = null;

export function initAudioDevicePanel(webamp: Webamp) {
  webampRef = webamp;
}

/** Builds the Audio output tab of Settings into `root`; returns its on-show refresh. */
export function mountAudioDevices(root: HTMLElement): () => void {
  root.innerHTML = `
    <section class="gr-section">
      <label class="gr-row gr-check">
        <input id="ad-leveler" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Even out loudness")}</span>
          <span class="gr-hint">${t("Brings quiet and loud tracks closer in volume, so you do not reach for the knob between songs")}</span>
        </span>
      </label>
      <label class="gr-row-inline" style="gap:8px">
        <span class="gr-label" style="white-space:nowrap">${t("Crossfade between tracks")}</span>
        <select id="ad-crossfade" class="gr-select" style="width:auto;flex:none">
          ${CROSSFADE_CHOICES.map((s) => `<option value="${s}">${s === 0 ? t("Off") : t("{n} s", { n: s })}</option>`).join("")}
        </select>
      </label>
      <span class="gr-hint">${t("The end of a track fades out while the next one fades in")}</span>
      <label class="gr-row-inline" style="gap:8px">
        <span class="gr-label" style="white-space:nowrap">${t("When the queue ends")}</span>
        <select id="ad-queue-end" class="gr-select" style="width:auto;flex:none">
          <option value="stop">${t("Stop the music")}</option>
          <option value="similar">${t("Play similar music")}</option>
        </select>
      </label>
      <span class="gr-hint">${t("Your album or playlist always plays to the end first. The same switch is in the menu")}</span>
      <label class="gr-row gr-check">
        <input id="ad-sleep-finish" type="checkbox" />
        <span class="gr-check-text">
          <span>${t("Sleep timer: finish the track")}</span>
          <span class="gr-hint">${t("When the time is up, music stops at the end of the current track, not in the middle. Radio stops right away")}</span>
        </span>
      </label>
    </section>
    <div id="ad-devices" class="gr-list" style="max-height:50vh"></div>
    <div id="ad-status" class="gr-msg">${t("Pick an output device")}</div>
  `;
  const leveler = root.querySelector<HTMLInputElement>("#ad-leveler")!;
  leveler.checked = isLevelerEnabled();
  leveler.addEventListener("change", () => setLevelerEnabled(leveler.checked));
  const crossfade = root.querySelector<HTMLSelectElement>("#ad-crossfade")!;
  crossfade.value = String(getCrossfadeSeconds());
  crossfade.addEventListener("change", () => setCrossfadeSeconds(Number(crossfade.value)));
  const finish = root.querySelector<HTMLInputElement>("#ad-sleep-finish")!;
  finish.checked = getFinishTrack();
  finish.addEventListener("change", () => setFinishTrack(finish.checked));
  const queueEnd = root.querySelector<HTMLSelectElement>("#ad-queue-end")!;
  queueEnd.addEventListener("change", () => setAutoplayEnabled(queueEnd.value === "similar"));
  return () => {
    queueEnd.value = isAutoplayEnabled() ? "similar" : "stop";
    void renderDevices();
  };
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
      container.innerHTML = `<div class="gr-empty">${t("No output devices found")}</div>`;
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
        <span class="gr-row-title">${escapeHtml(device.label || t("Default device"))}</span>
      `;

      row.addEventListener("click", async () => {
        const success = await setAudioDevice(device.deviceId);
        if (success) {
          localStorage.setItem("goamp_audio_device_id", device.deviceId);
          await renderDevices();
          setTone(status, t("Playing through {v}", { v: device.label || t("the default device") }), "ok");
        } else {
          setTone(status, t("Could not switch the device"), "error");
        }
      });

      container.appendChild(row);
    }

    setTone(status, t("Output devices: {n}", { n: outputs.length }), "muted");
  } catch (e) {
    showLoadError(container, { what: t("Could not list the audio devices"), error: e, context: "audio.list_devices", retry: () => renderDevices() });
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
