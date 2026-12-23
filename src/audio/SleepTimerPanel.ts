import { retroPanel, mountPanel } from "../webamp/retro-ui";
import { wireDismiss } from "../lib/ui-utils";
import { t } from "../i18n";
import {
  SLEEP_CHOICES,
  getFinishTrack,
  getSleepTimer,
  minutesLeft,
  onSleepTimerChange,
  setSleepTimer,
} from "./sleep-timer";

let panel: HTMLDivElement | null = null;
let visible = false;

/** Label for the menu: shows the time left while the timer runs. */
export function sleepTimerLabel(): string {
  const { mode, msLeft } = getSleepTimer();
  if (mode === "minutes") return t("Sleep timer: {n} min", { n: minutesLeft(msLeft) });
  if (mode === "track") return t("Sleep timer: after this track");
  return t("Sleep timer");
}

export function toggleSleepTimerPanel() {
  if (!panel) createPanel();
  if (!panel) return;
  visible = !visible;
  panel.style.display = visible ? "flex" : "none";
  if (visible) render();
}

function createPanel() {
  const win = retroPanel({
    id: "sleep-timer-panel",
    title: t("Sleep timer"),
    width: 280,
    onClose: toggleSleepTimerPanel,
    closeId: "sleep-close",
    closeLabel: t("Close Sleep timer"),
  });
  panel = win.panel;
  win.body.innerHTML = `
    <span id="sleep-hint" class="gr-hint"></span>
    <div id="sleep-choices" class="gr-chips">
      ${SLEEP_CHOICES.map((m) => `<button class="gr-btn gr-btn--sm" data-min="${m}">${t("{n} min", { n: m })}</button>`).join("")}
      <button class="gr-btn gr-btn--sm" data-track="1">${t("After this track")}</button>
    </div>
    <div class="gr-row-inline">
      <span id="sleep-status" class="gr-msg gr-grow"></span>
      <button id="sleep-off" class="gr-btn gr-btn--sm">${t("Turn off")}</button>
    </div>
  `;
  win.body.querySelectorAll<HTMLButtonElement>("#sleep-choices button").forEach((b) => {
    b.addEventListener("click", () => {
      if (b.dataset.track) setSleepTimer("track");
      else setSleepTimer("minutes", Number(b.dataset.min));
    });
  });
  win.body.querySelector("#sleep-off")!.addEventListener("click", () => setSleepTimer("off"));
  onSleepTimerChange(render);
  // The minutes left tick down while the window is open.
  setInterval(() => { if (visible) render(); }, 15_000);
  mountPanel(panel);
  wireDismiss(panel, () => { if (visible) toggleSleepTimerPanel(); });
}

function render() {
  if (!panel) return;
  const { mode } = getSleepTimer();
  const hint = panel.querySelector("#sleep-hint");
  if (hint) {
    hint.textContent = getFinishTrack()
      ? t("When the time is up, the current track plays to its end")
      : t("Stops playback and fades the volume out at the end");
  }
  const status = panel.querySelector("#sleep-status");
  if (status) status.textContent = mode === "off" ? t("Off") : sleepTimerLabel();
  const off = panel.querySelector<HTMLButtonElement>("#sleep-off");
  if (off) off.disabled = mode === "off";
}
