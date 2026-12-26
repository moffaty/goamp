import type Webamp from "webamp";

/** Relative luminance (WCAG 2.1) */
export function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const rgb = [
    parseInt(h.slice(0, 2), 16) || 0,
    parseInt(h.slice(2, 4), 16) || 0,
    parseInt(h.slice(4, 6), 16) || 0,
  ].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

/** Ensure text is readable on background — flip to white/black if contrast < 4.5:1 */
export function ensureContrast(textColor: string, bgColor: string): string {
  const lText = luminance(textColor);
  const lBg = luminance(bgColor);
  const ratio = (Math.max(lText, lBg) + 0.05) / (Math.min(lText, lBg) + 0.05);
  if (ratio >= 4.5) return textColor;
  return lBg > 0.4 ? "#000000" : "#ffffff";
}

export interface SkinColors {
  bg: string;
  fg: string;
  text: string;
  accent: string;
  textBg: string;
}

const DEFAULT_COLORS: SkinColors = {
  bg: "#1d2439",
  fg: "#2a3555",
  text: "#00ff00",
  accent: "#ffcc00",
  textBg: "#0a0e1a",
};

/** Read skin colors from Webamp Redux store */
export function getSkinColors(webamp: Webamp | null): SkinColors {
  if (!webamp) return DEFAULT_COLORS;
  try {
    const state = (webamp as any).store?.getState();
    const colors: string[] = state?.display?.skinColors || [];
    if (colors.length >= 5) {
      const bg = colors[3] || DEFAULT_COLORS.bg;
      const rawText = colors[0] || DEFAULT_COLORS.text;
      const rawAccent = colors[18] || colors[2] || DEFAULT_COLORS.accent;
      return {
        bg,
        fg: colors[4] || DEFAULT_COLORS.fg,
        text: ensureContrast(rawText, bg),
        accent: ensureContrast(rawAccent, bg),
        textBg: colors[1] || DEFAULT_COLORS.textBg,
      };
    }
  } catch {}
  return DEFAULT_COLORS;
}

/** HTML-escape a string, for text and for quoted attributes alike */
const _escapeDiv = document.createElement("div");
export function escapeHtml(s: string): string {
  _escapeDiv.textContent = s;
  return _escapeDiv.innerHTML.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Format seconds as m:ss */
export function formatDuration(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/**
 * Close a persistent toggle-panel (one that flips `display`, not one that is
 * removed) on Escape or a click outside it. Listeners live for the app's
 * lifetime — the panel is created once — and no-op while it is hidden.
 * ponytail: uses mousedown, not click, so the menu-row click that opened the
 * panel can't bubble straight into this handler and re-close it.
 *
 * Only a primary-button press outside the player counts as "outside": the
 * player (#webamp) and GOAMP's context menu stay usable while a panel is
 * open, and the right-click that opens the menu must not close the panel —
 * otherwise the menu entry that toggles it would re-open it instead.
 */
const DISMISS_IGNORED = ["#webamp", "#goamp-context-menu", ".phone-ui"];

/** Windows that close on Escape. */
const ESCAPABLE = "data-goamp-escape";

export function closesOnEscape(panel: HTMLElement): void {
  panel.setAttribute(ESCAPABLE, "");
}

/** One press of Escape closes one window: the one in front. */
export function isFrontWindow(panel: HTMLElement): boolean {
  // A skin window is stacked by its wrapper in Webamp's layer.
  const z = (el: HTMLElement) =>
    Number((el.parentElement?.dataset.goampSkin !== undefined ? el.parentElement : el).style.zIndex) || 0;
  return ![...document.querySelectorAll<HTMLElement>(`[${ESCAPABLE}]`)].some(
    (other) => other !== panel && other.style.display !== "none" && z(other) > z(panel),
  );
}

const isOpen = (panel: HTMLElement) => panel.isConnected && panel.style.display !== "none";

/** Closes the window on Escape when it is in front; clicks outside leave it open.
 *  Returns what stops it, for windows that are built anew on each opening. */
export function wireEscape(panel: HTMLElement, close: () => void): () => void {
  closesOnEscape(panel);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !isOpen(panel) || !isFrontWindow(panel)) return;
    e.stopImmediatePropagation();
    close();
  };
  document.addEventListener("keydown", onKey);
  return () => document.removeEventListener("keydown", onKey);
}

export function wireDismiss(panel: HTMLElement, close: () => void): void {
  wireEscape(panel, close);
  document.addEventListener("mousedown", (e) => {
    if (!isOpen(panel) || e.button !== 0) return;
    const target = e.target as Node;
    if (panel.contains(target)) return;
    if (target instanceof Element && DISMISS_IGNORED.some((sel) => target.closest(sel))) return;
    close();
  });
}
