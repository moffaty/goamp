import {
  featureFlagsList,
  featureFlagsSet,
  FLAGS_CHANGED,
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

/**
 * The flags something reads. The database holds more, but no code looks at
 * them, and a switch that changes nothing is worse than none.
 */
const FLAG_LABELS: Record<string, string> = {
  auto_scrobble: t("Scrobble what I play"),
  lastfm_scrobble: t("Send to Last.fm"),
  listenbrainz_scrobble: t("Send to ListenBrainz"),
};

function renderFlags(el: HTMLDivElement, flags: FeatureFlag[]) {
  el.innerHTML = `<div class="gr-list">${flags
    .filter((f) => f.key in FLAG_LABELS)
    .map(
      (f) => `
      <label class="gr-row gr-check" data-key="${escapeHtml(f.key)}">
        <input type="checkbox" class="ff-toggle" data-key="${escapeHtml(f.key)}" ${f.enabled ? "checked" : ""} />
        <span class="gr-check-text">
          <span>${escapeHtml(FLAG_LABELS[f.key])}</span>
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
        window.dispatchEvent(new Event(FLAGS_CHANGED));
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
          setTone(section.querySelector("#rec-msg"), t("Could not remove {tag}: {v}", { tag: tw.tag, v: errorText(e) }), "error");
        }
      });
      parent.appendChild(chip);
    };

    weights.filter((w) => w.weight > 1.0).forEach((w) => renderChip(w, boostedEl));
    weights.filter((w) => w.weight < 1.0).forEach((w) => renderChip(w, blockedEl));
  } catch {
    // Non-fatal if rec tables not ready
  }
}
