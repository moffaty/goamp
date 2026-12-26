/**
 * Keyboard shortcuts for GOAMP commands.
 *
 * Keys are written the way the menu shows them ("Ctrl+Shift+O"). Matching
 * uses KeyboardEvent.code, not .key, so shortcuts keep working on non-Latin
 * layouts (on a Russian layout Ctrl+O produces key "щ" but code "KeyO").
 * Ctrl also matches Cmd, for macOS.
 */

export interface Shortcut {
  keys: string;
  run: () => void;
}

interface ParsedKeys {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  code: string;
}

const NAMED_CODES: Record<string, string> = {
  "`": "Backquote",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
};

export function parseKeys(keys: string): ParsedKeys {
  const parts = keys.split("+");
  const key = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1).map((m) => m.toLowerCase()));
  let code: string;
  if (/^[a-z]$/i.test(key)) code = `Key${key.toUpperCase()}`;
  else if (/^[0-9]$/.test(key)) code = `Digit${key}`;
  else code = NAMED_CODES[key] ?? key;
  return { ctrl: mods.has("ctrl"), shift: mods.has("shift"), alt: mods.has("alt"), code };
}

export function matchesShortcut(e: KeyboardEvent, keys: string): boolean {
  const k = parseKeys(keys);
  return (
    e.code === k.code &&
    (e.ctrlKey || e.metaKey) === k.ctrl &&
    e.shiftKey === k.shift &&
    e.altKey === k.alt
  );
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/**
 * Listen for the shortcuts that `list()` returns. The list is read on every
 * key press, so it may change at runtime. Shortcuts without Ctrl are ignored
 * while the user types into a field. Returns a function that stops listening.
 */
export function bindShortcuts(list: () => Shortcut[]): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.repeat) return;
    for (const s of list()) {
      if (!matchesShortcut(e, s.keys)) continue;
      if (!parseKeys(s.keys).ctrl && isTyping(e.target)) return;
      // Space presses the button or the row that has the focus.
      if (e.code === "Space" && (e.target as HTMLElement | null)?.closest?.("button, a, [role], [tabindex]")) return;
      e.preventDefault();
      // First and alone: Webamp has its own keys, Ctrl+D among them.
      e.stopImmediatePropagation();
      s.run();
      return;
    }
  };
  document.addEventListener("keydown", onKey, true);
  return () => document.removeEventListener("keydown", onKey, true);
}
