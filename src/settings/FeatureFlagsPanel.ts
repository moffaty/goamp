import {
  featureFlagsList,
  featureFlagsSet,
  refreshFlagCache,
  type FeatureFlag,
} from "./feature-flags-service";
import { escapeHtml, wireDismiss } from "../lib/ui-utils";
import { invoke } from "@tauri-apps/api/core";
import type { TagWeight } from "../recommendations/mood-service";
import { retroPanel, setTone, errorText, mountPanel, showLoadError } from "../webamp/retro-ui";
import { retroIcon } from "../webamp/retro";
import { t } from '../i18n'

let panel: HTMLDivElement | null = null;
let visible = false;

export function toggleFeatureFlagsPanel() {
  if (!panel) createPanel();
  visible = !visible;
  panel!.style.display = visible ? "flex" : "none";
  if (visible) loadFlags();
}

function createPanel() {
  const win = retroPanel({
    id: "feature-flags-overlay",
    title: t("Feature flags"),
    width: 360,
    onClose: () => toggleFeatureFlagsPanel(),
    closeId: "ff-close",
    closeLabel: t("Close Feature Flags"),
  });
  panel = win.panel;
  win.body.innerHTML = `<div id="ff-list" class="gr-section"></div>`;
  mountPanel(panel);
  wireDismiss(panel, () => { if (visible) toggleFeatureFlagsPanel(); });
}

async function loadFlags() {
  const list = panel?.querySelector("#ff-list") as HTMLDivElement;
  if (!list) return;

  try {
    const flags = await featureFlagsList();
    renderFlags(list, flags);
  } catch (e) {
    showLoadError(list, { what: t("Could not load the experiments"), error: e, context: "flags.load", retry: () => loadFlags() });
    return;
  }
  // Rec settings are non-fatal — run separately so errors don't clear the flag list
  renderRecSettings(list).catch(() => {});
}

function renderFlags(el: HTMLDivElement, flags: FeatureFlag[]) {
  // The description is what a person reads; the key stays as quiet mono meta.
  el.innerHTML = `<div class="gr-list">${flags
    .map(
      (f) => `
      <label class="gr-row gr-check" data-key="${escapeHtml(f.key)}">
        <input type="checkbox" class="ff-toggle" data-key="${escapeHtml(f.key)}" ${f.enabled ? "checked" : ""} />
        <span class="gr-check-text">
          <span>${escapeHtml(f.description)}</span>
          <span class="gr-meta gr-mono">${escapeHtml(f.key)}</span>
        </span>
      </label>
    `,
    )
    .join("")}</div>`;

  el.querySelectorAll(".ff-toggle").forEach((cb) => {
    cb.addEventListener("change", async () => {
      const input = cb as HTMLInputElement;
      const key = input.dataset.key!;
      const enabled = input.checked;
      try {
        await featureFlagsSet(key, enabled);
        await refreshFlagCache();
      } catch (e) {
        console.error("[GOAMP] Failed to set flag:", e);
        input.checked = !enabled; // revert
      }
    });
  });
}

async function renderRecSettings(container: HTMLDivElement): Promise<void> {
  const section = document.createElement("section");
  section.className = "gr-section";
  section.innerHTML = `
    <span class="gr-section-title">${t("Recommendations")}</span>
    <span class="gr-label">${t("Boosted tags")}</span>
    <div id="rec-boosted-tags" class="gr-chips"><span class="gr-meta">${t("None")}</span></div>
    <span class="gr-label">${t("Blocked tags")}</span>
    <div id="rec-blocked-tags" class="gr-chips"><span class="gr-meta">${t("None")}</span></div>
    <label class="gr-label" for="rec-mood-influence">${t("Mood influence")}</label>
    <input type="range" id="rec-mood-influence" class="gr-range" min="1" max="7" step="1" value="4" />
    <div class="gr-range-scale gr-meta"><span>${t("Weak")}</span><span>${t("Strong")}</span></div>
    <label class="gr-label" for="rec-discovery">${t("Discovery, new tracks per batch")}</label>
    <input type="range" id="rec-discovery" class="gr-range" min="0" max="10" step="1" value="5" />
    <div class="gr-range-scale gr-meta gr-mono"><span>0</span><span>10</span></div>
    <div id="rec-msg" class="gr-msg"></div>
  `;
  container.appendChild(section);

  try {
    const weights: TagWeight[] = await invoke("list_tag_weights", { scope: "global" });
    const boostedEl = section.querySelector("#rec-boosted-tags") as HTMLDivElement;
    const blockedEl = section.querySelector("#rec-blocked-tags") as HTMLDivElement;

    const renderChip = (tw: TagWeight, parent: HTMLDivElement) => {
      parent.querySelector(".gr-meta")?.remove();
      const chip = document.createElement("button");
      chip.className = "gr-btn gr-btn--sm";
      chip.title = t("Remove");
      chip.innerHTML = `${escapeHtml(tw.tag)}<span class="gr-icon">${retroIcon("close")}</span>`;
      chip.addEventListener("click", async () => {
        try {
          await invoke("delete_tag_weight", { tag: tw.tag, scope: tw.scope });
          chip.remove();
        } catch (e) {
          setTone(section.querySelector("#rec-msg"), `Could not remove ${tw.tag}: ${errorText(e)}`, "error");
        }
      });
      parent.appendChild(chip);
    };

    weights.filter((w) => w.weight > 1.0).forEach((w) => renderChip(w, boostedEl));
    weights.filter((w) => w.weight < 1.0).forEach((w) => renderChip(w, blockedEl));
  } catch {
    // Non-fatal if rec tables not ready
  }

  const moodSlider = section.querySelector("#rec-mood-influence") as HTMLInputElement;
  const discoverySlider = section.querySelector("#rec-discovery") as HTMLInputElement;

  const savedMood = await invoke("get_setting", { key: "rec_mood_influence" }).catch(() => "4");
  const savedDisc = await invoke("get_setting", { key: "rec_discovery_count" }).catch(() => "5");
  moodSlider.value = String(savedMood ?? "4");
  discoverySlider.value = String(savedDisc ?? "5");

  moodSlider.addEventListener("change", () =>
    invoke("set_setting", { key: "rec_mood_influence", value: moodSlider.value }).catch(() => {})
  );
  discoverySlider.addEventListener("change", () =>
    invoke("set_setting", { key: "rec_discovery_count", value: discoverySlider.value }).catch(() => {})
  );
}
