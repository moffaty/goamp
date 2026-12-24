import {
  addCustomPresetFromFile,
  removeCustomPreset,
  listCustomPresets,
} from "./butterchurn";
import { escapeHtml, wireEscape } from "../lib/ui-utils";
import { retroPanel, setTone, mountPanel } from "./retro-ui";
import { retroIcon } from "./retro";
import { isPresetSwitchOn, setPresetSwitch } from "./preset-switch";
import { openMilkdrop, placeMilkdrop } from "./milkdrop-controller";
import type Webamp from "webamp";
import type { PlayerStore } from "../player/PlayerStore";
import { t } from '../i18n'

let panel: HTMLDivElement | null = null;
let webampInstance: Webamp | null = null;
let storeInstance: PlayerStore | null = null;
let currentFilter = "";
let stopWatching: (() => void) | null = null;

export function initVisualizerPanel(webamp: Webamp, store: PlayerStore) {
  webampInstance = webamp;
  storeInstance = store;
}

export function isVisualizerPanelOpen(): boolean {
  return panel !== null;
}

export function toggleVisualizerPanel() {
  if (panel) {
    stopWatching?.();
    stopWatching = null;
    panel.remove();
    panel = null;
  } else {
    // The picture beside the list is the preview of what is picked.
    openMilkdrop();
    openPanel();
  }
}

function openPanel() {
  const allPresets = storeInstance?.getMilkdropPresets() ?? [];
  const customNames = new Set(listCustomPresets());

  const win = retroPanel({
    id: "visualizer-panel",
    title: t("Visualizer presets"),
    width: 440,
    onClose: toggleVisualizerPanel,
    closeId: "viz-close",
    closeLabel: t("Close Visualizer Presets"),
  });
  panel = win.panel;
  panel.style.display = "flex";
  win.body.innerHTML = `
    <div class="gr-row-inline">
      <input id="viz-search" class="gr-input" type="text" placeholder="${t("Search {n} presets", { n: allPresets.length })}" value="${escapeHtml(currentFilter)}" />
      <button id="viz-reload-btn" class="gr-btn" title="${t("Reload the visualizer with your presets")}">${t("Reload")}</button>
    </div>
    <div class="gr-row-inline">
      <input type="file" id="viz-file-input" accept=".json" multiple style="display:none;" />
      <button id="viz-add-btn" class="gr-btn gr-btn--sm"><span class="gr-icon">${retroIcon("plus")}</span>${t("Add preset file")}</button>
      <span id="viz-add-status" class="gr-msg"></span>
    </div>
    <div id="viz-preset-list" class="gr-list" tabindex="0" style="outline:none;height:360px;max-height:55vh"></div>
  `;

  mountPanel(panel);
  wireEscape(panel, toggleVisualizerPanel);
  renderPresetList(allPresets, customNames);

  const searchInput = panel.querySelector("#viz-search") as HTMLInputElement;
  searchInput.addEventListener("input", () => {
    currentFilter = searchInput.value;
    renderPresetList(storeInstance?.getMilkdropPresets() ?? [], customNames);
  });
  searchInput.focus();

  // Up and Down go through the list, each step on screen at once.
  panel.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    e.stopPropagation();
    stepPreset(e.key === "ArrowDown" ? 1 : -1);
  });

  // Presets load a moment after the visualizer opens, and the music changes them.
  let count = allPresets.length;
  let shown = storeInstance?.getMilkdropPresetIndex();
  stopWatching = storeInstance?.subscribe(() => {
    const presets = storeInstance?.getMilkdropPresets() ?? [];
    if (presets.length !== count) {
      count = presets.length;
      searchInput.placeholder = t("Search {n} presets", { n: count });
      renderPresetList(presets, new Set(listCustomPresets()));
    }
    const now = storeInstance?.getMilkdropPresetIndex();
    if (now !== shown) {
      shown = now;
      markShown();
    }
  }) ?? null;

  const fileInput = panel.querySelector("#viz-file-input") as HTMLInputElement;
  panel.querySelector("#viz-add-btn")!.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", async () => {
    const files = Array.from(fileInput.files || []);
    const status = panel?.querySelector("#viz-add-status") as HTMLElement;
    if (!files.length) return;

    let added = 0;
    let failed = 0;
    for (const file of files) {
      try {
        await addCustomPresetFromFile(file);
        added++;
      } catch (e) {
        failed++;
        console.error("[GOAMP] Failed to add preset:", file.name, e);
      }
    }

    if (status) {
      setTone(status, failed ? t("Added: {added}, failed: {failed}", { added, failed }) : t("Added: {added}", { added }), failed ? "error" : "ok");
    }
    fileInput.value = "";
    const updatedCustomNames = new Set(listCustomPresets());
    renderPresetList(storeInstance?.getMilkdropPresets() ?? [], updatedCustomNames);
  });

  panel.querySelector("#viz-reload-btn")!.addEventListener("click", () => {
    reloadVisualizer();
  });
}

function renderPresetList(allPresets: string[], customNames: Set<string>) {
  const list = panel?.querySelector("#viz-preset-list");
  if (!list) return;

  const filter = currentFilter.toLowerCase();
  const filtered = allPresets
    .map((name, index) => ({ name, index }))
    .filter(({ name }) => !filter || name.toLowerCase().includes(filter));

  const customFiltered = listCustomPresets().filter(
    (name) => !filter || name.toLowerCase().includes(filter)
  );

  // Custom presets (with remove button)
  const customRows = customFiltered.map((name) => {
    const inBuiltin = allPresets.findIndex((n) => n === name);
    const idx = inBuiltin >= 0 ? inBuiltin : -1;
    return `
      <div class="gr-row viz-preset-row" data-name="${escapeAttr(name)}" data-index="${idx}" data-custom="1">
        <span class="gr-icon" title="${t("Your preset")}" style="color:var(--gr-text-3)">${retroIcon("star")}</span>
        <span class="gr-row-title" title="${escapeAttr(name)}">${escapeHtml(name)}</span>
        <button class="gr-btn gr-btn--icon viz-del-btn" data-name="${escapeAttr(name)}" title="${t("Remove preset")}" aria-label="${t("Remove preset")}"><span class="gr-icon">${retroIcon("close")}</span></button>
      </div>`;
  });

  // Built-in presets (excluding ones already listed as custom)
  const builtinRows = filtered
    .filter(({ name }) => !customNames.has(name))
    .map(({ name, index }) => `
      <div class="gr-row viz-preset-row" data-name="${escapeAttr(name)}" data-index="${index}">
        <span class="gr-icon"></span>
        <span class="gr-row-title" title="${escapeAttr(name)}">${escapeHtml(name)}</span>
      </div>`);

  if (allPresets.length === 0) {
    list.innerHTML = `<div class="gr-empty">${t("Loading presets…")}</div>`;
    return;
  }

  if (customRows.length === 0 && builtinRows.length === 0) {
    list.innerHTML = `<div class="gr-empty">${escapeHtml(t("No presets match {q}", { q: currentFilter }))}</div>`;
    return;
  }

  list.innerHTML = customRows.join("") + builtinRows.join("");

  list.querySelectorAll<HTMLElement>(".viz-preset-row").forEach((row) => {
    row.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest(".viz-del-btn")) return;
      const idx = parseInt(row.dataset.index ?? "-1", 10);
      if (idx >= 0 && storeInstance) {
        // A picked preset stays: the automatic switch would take it away.
        if (isPresetSwitchOn()) setPresetSwitch(false);
        storeInstance.selectMilkdropPreset(idx);
        markShown();
        // For Up and Down after a click.
        (list as HTMLElement).focus({ preventScroll: true });
      }
    });
  });

  markShown();

  list.querySelectorAll<HTMLElement>(".viz-del-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const name = btn.dataset.name!;
      removeCustomPreset(name);
      const updatedCustomNames = new Set(listCustomPresets());
      renderPresetList(storeInstance?.getMilkdropPresets() ?? [], updatedCustomNames);
    });
  });
}

/** Marks the preset on screen, like the playing track in Webamp. */
function markShown() {
  const list = panel?.querySelector<HTMLElement>("#viz-preset-list");
  if (!list) return;
  const index = String(storeInstance?.getMilkdropPresetIndex() ?? "");
  list.querySelectorAll<HTMLElement>(".viz-preset-row").forEach((row) => {
    const active = row.dataset.index === index;
    row.classList.toggle("is-active", active);
    if (!active) return;
    const [r, l] = [row.getBoundingClientRect(), list.getBoundingClientRect()];
    if (r.top < l.top || r.bottom > l.bottom) row.scrollIntoView({ block: "center" });
  });
}

function stepPreset(step: 1 | -1) {
  const rows = Array.from(panel?.querySelectorAll<HTMLElement>(".viz-preset-row") ?? [])
    .filter((row) => Number(row.dataset.index) >= 0);
  if (!rows.length) return;
  const at = rows.findIndex((row) => row.classList.contains("is-active"));
  const next = at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + step));
  if (isPresetSwitchOn()) setPresetSwitch(false);
  storeInstance?.selectMilkdropPreset(Number(rows[next]!.dataset.index));
}

function reloadVisualizer() {
  if (!webampInstance) return;
  const store = (webampInstance as any).store;
  if (!store) return;

  // Close and reopen milkdrop to force getPresets() to re-run with new custom presets
  store.dispatch({ type: "ENABLE_MILKDROP", open: false });
  setTimeout(() => {
    store.dispatch({ type: "ENABLE_MILKDROP", open: true });
    // ENABLE_MILKDROP puts it in the corner of the screen.
    placeMilkdrop();
  }, 100);

  // Close panel — user needs to reopen Milkdrop
  setTimeout(() => {
    if (panel) {
      const status = panel.querySelector("#viz-add-status") as HTMLElement;
      if (status) {
        setTone(status, t("Reloaded. Open the visualizer to see new presets"), "ok");
      }
    }
  }, 200);
}

function escapeAttr(s: string): string {
  return s.replace(/"/g, "&quot;");
}
