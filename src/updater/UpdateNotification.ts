/**
 * "Update available" window. Opens beside the player (not in a corner of
 * the transparent full-screen window, where nobody saw it), downloads with
 * a visible percentage, stops the P2P node so the installer can replace its
 * file, installs and restarts. "Later" closes the window; the GOAMP menu then
 * offers the update at the top until the next launch.
 */
import { check } from "@tauri-apps/plugin-updater";
import type { Update } from "@tauri-apps/plugin-updater";
import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { retroPanel, setTone, errorText, bringToFront, mountPanel } from "../webamp/retro-ui";
import { placeBeside } from "../webamp/place-beside";
import { t } from '../i18n'

export const UPDATE_ID = "update-banner";

let pending: Update | null = null;
let panel: HTMLDivElement | null = null;
let installing = false;

/** Version of an update found this session and not installed yet. */
export function pendingUpdateVersion(): string | null {
  return pending && !installing ? pending.version : null;
}

export async function checkForUpdates(): Promise<void> {
  try {
    const update = await check();
    if (!update) return;
    pending = update;
    showUpdateWindow();
  } catch (e) {
    console.warn("[GOAMP] Update check failed:", e);
  }
}

/** Show the update window again (from the menu after "Later"). */
export function showUpdateWindow(): void {
  if (!pending) return;
  if (panel) {
    panel.style.display = "flex";
    bringToFront(panel);
    return;
  }
  const update = pending;
  const win = retroPanel({
    id: UPDATE_ID,
    title: t("Update available"),
    width: 280,
    onClose: () => hideUpdateWindow(),
    closeId: "update-close",
    closeLabel: t("Close update window"),
  });
  panel = win.panel;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("Update available"));
  const current = (update as { currentVersion?: string }).currentVersion;
  win.body.innerHTML = `
    <div id="update-text" class="gr-lcd gr-lcd-big">${escape(t("GOAMP {v} is ready", { v: update.version }))}</div>
    ${current ? `<span class="gr-meta">${escape(t("You have {v}", { v: current }))}</span>` : ""}
    <div id="update-msg" class="gr-msg" role="status"></div>
    <div class="gr-row-inline">
      <button id="update-install" type="button" class="gr-btn gr-btn--primary gr-grow">${t("Update and restart")}</button>
      <button id="update-dismiss" type="button" class="gr-btn">${t("Later")}</button>
    </div>
  `;
  mountPanel(panel);
  const anchors = ["main-window", "equalizer-window", "playlist-window"]
    .map((id) => document.getElementById(id))
    .filter((el): el is HTMLElement => el !== null);
  placeBeside(panel, anchors);
  panel.style.display = "flex";
  bringToFront(panel);

  panel.querySelector("#update-install")!.addEventListener("click", () => void install(update));
  panel.querySelector("#update-dismiss")!.addEventListener("click", () => hideUpdateWindow());
}

function hideUpdateWindow(): void {
  if (installing) return;
  if (panel) panel.style.display = "none";
}

function escape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function setText(text: string, tone: "info" | "error" | "muted" = "info"): void {
  setTone(panel?.querySelector("#update-msg"), text, tone);
}

async function install(update: Update): Promise<void> {
  if (installing) return;
  installing = true;
  const installBtn = panel?.querySelector<HTMLButtonElement>("#update-install");
  const laterBtn = panel?.querySelector<HTMLButtonElement>("#update-dismiss");
  if (installBtn) installBtn.disabled = true;
  if (laterBtn) laterBtn.disabled = true;

  let total = 0;
  let done = 0;
  try {
    setText(t("Downloading"));
    await update.download((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      else if (event.event === "Progress") {
        done += event.data.chunkLength;
        if (total > 0) setText(`${t("Downloading")} ${Math.min(100, Math.round((done / total) * 100))}%`);
      } else if (event.event === "Finished") setText(t("Installing"));
    });
    // A running goamp-node.exe locks its file and the Windows installer
    // stops with "Error opening file for writing".
    await invoke("node_stop").catch(() => {});
    setText(t("Installing"));
    // On Windows the installer takes over and closes the app here.
    await update.install();
    setText(t("Restarting"));
    await relaunch();
  } catch (e) {
    installing = false;
    // The old version goes on, with its P2P part.
    void invoke("node_start").catch(() => {});
    if (installBtn) installBtn.disabled = false;
    if (laterBtn) laterBtn.disabled = false;
    setText(t("Update failed: {v}", { v: errorText(e) }), "error");
    console.error("[GOAMP] Update failed:", e);
  }
}

/** Test hook. */
export function _resetUpdateForTests(): void {
  panel?.remove();
  panel = null;
  pending = null;
  installing = false;
}
