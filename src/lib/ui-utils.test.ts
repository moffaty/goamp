import { describe, it, expect, vi } from "vitest";
import { luminance, ensureContrast, formatDuration, escapeHtml, getSkinColors, wireDismiss } from "./ui-utils";

describe("luminance", () => {
  it("returns 0 for black", () => {
    expect(luminance("#000000")).toBe(0);
  });

  it("returns 1 for white", () => {
    expect(luminance("#ffffff")).toBeCloseTo(1, 4);
  });

  it("returns ~0.2126 for pure red", () => {
    expect(luminance("#ff0000")).toBeCloseTo(0.2126, 4);
  });

  it("handles hex without #", () => {
    expect(luminance("000000")).toBe(0);
  });
});

describe("ensureContrast", () => {
  it("returns original color when contrast is sufficient", () => {
    // White text on black bg — max contrast
    expect(ensureContrast("#ffffff", "#000000")).toBe("#ffffff");
  });

  it("flips to white on dark background when contrast is poor", () => {
    // Dark gray text on dark bg
    expect(ensureContrast("#222222", "#111111")).toBe("#ffffff");
  });

  it("flips to black on light background when contrast is poor", () => {
    // Light gray text on light bg
    expect(ensureContrast("#dddddd", "#eeeeee")).toBe("#000000");
  });

  it("keeps green on black (good contrast)", () => {
    expect(ensureContrast("#00ff00", "#000000")).toBe("#00ff00");
  });
});

describe("formatDuration", () => {
  it("formats 0 seconds", () => {
    expect(formatDuration(0)).toBe("0:00");
  });

  it("formats seconds only", () => {
    expect(formatDuration(5)).toBe("0:05");
  });

  it("formats minutes and seconds", () => {
    expect(formatDuration(65)).toBe("1:05");
  });

  it("formats 10+ minutes", () => {
    expect(formatDuration(600)).toBe("10:00");
  });

  it("pads single-digit seconds", () => {
    expect(formatDuration(61)).toBe("1:01");
  });

  it("handles fractional seconds", () => {
    expect(formatDuration(65.7)).toBe("1:05");
  });
});

describe("escapeHtml", () => {
  it("escapes angle brackets", () => {
    expect(escapeHtml("<script>alert('xss')</script>")).not.toContain("<script>");
  });

  it("escapes ampersands", () => {
    expect(escapeHtml("foo & bar")).toBe("foo &amp; bar");
  });

  it("passes plain text through", () => {
    expect(escapeHtml("hello world")).toBe("hello world");
  });

  it("cannot be broken out of inside an attribute", () => {
    const text = `x" onmouseover="alert(1)' y`;
    const box = document.createElement("div");
    box.innerHTML = `<b title="${escapeHtml(text)}" lang='${escapeHtml(text)}'></b>`;
    const b = box.firstElementChild!;
    expect(b.getAttributeNames()).toEqual(["title", "lang"]);
    expect(b.getAttribute("title")).toBe(text);
    expect(b.getAttribute("lang")).toBe(text);
  });
});

describe("getSkinColors", () => {
  it("returns default colors when webamp is null", () => {
    const colors = getSkinColors(null);
    expect(colors.bg).toBe("#1d2439");
    expect(colors.text).toBe("#00ff00");
    expect(colors.accent).toBe("#ffcc00");
  });

  it("returns default colors when store is unavailable", () => {
    const fakeWebamp = {} as any;
    const colors = getSkinColors(fakeWebamp);
    expect(colors.bg).toBe("#1d2439");
  });

  it("returns default colors when skinColors is empty", () => {
    const fakeWebamp = {
      store: {
        getState: () => ({ display: { skinColors: [] } }),
      },
    } as any;
    const colors = getSkinColors(fakeWebamp);
    expect(colors.bg).toBe("#1d2439");
  });

  it("extracts colors from Webamp store when available", () => {
    const skinColors = [
      "#00ff00", // 0 - text
      "#0a0e1a", // 1 - textBg
      "#ffcc00", // 2 - accent fallback
      "#1d2439", // 3 - bg
      "#2a3555", // 4 - fg
      "#000000", "#000000", "#000000", "#000000", "#000000",
      "#000000", "#000000", "#000000", "#000000", "#000000",
      "#000000", "#000000", "#000000",
      "#ff6600", // 18 - accent primary
    ];
    const fakeWebamp = {
      store: {
        getState: () => ({ display: { skinColors } }),
      },
    } as any;
    const colors = getSkinColors(fakeWebamp);
    expect(colors.bg).toBe("#1d2439");
    expect(colors.fg).toBe("#2a3555");
    expect(colors.textBg).toBe("#0a0e1a");
  });
});

describe("wireDismiss", () => {
  function setup() {
    document.body.innerHTML = `
      <div id="panel" style="display:flex"><button id="inside"></button></div>
      <div id="webamp"><button id="play"></button></div>
      <div id="goamp-context-menu"><div id="row"></div></div>
      <div id="elsewhere"></div>`;
    const panel = document.getElementById("panel")!;
    const close = vi.fn(() => { panel.style.display = "none"; });
    wireDismiss(panel, close);
    return { panel, close };
  }
  const press = (id: string, button = 0) =>
    document.getElementById(id)!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button }));

  it("closes on a primary click outside the player", () => {
    const { close } = setup();
    press("elsewhere");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("stays open for clicks inside the panel, the player and the context menu", () => {
    const { close } = setup();
    press("inside");
    press("play");
    press("row");
    expect(close).not.toHaveBeenCalled();
  });

  it("ignores non-primary buttons, so the right-click opening the menu keeps it open", () => {
    const { close } = setup();
    press("elsewhere", 2);
    expect(close).not.toHaveBeenCalled();
  });

  it("one Escape closes only the window in front", () => {
    document.body.innerHTML = `<div id="a" style="z-index:5"></div><div id="b" style="z-index:9"></div>`;
    const closed: string[] = [];
    for (const id of ["a", "b"]) {
      const el = document.getElementById(id)!;
      wireDismiss(el, () => { closed.push(id); el.style.display = "none"; });
    }
    const esc = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    esc();
    expect(closed).toEqual(["b"]);
    esc();
    expect(closed).toEqual(["b", "a"]);
  });

  it("closes on Escape only while open", () => {
    const { panel, close } = setup();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(panel.style.display).toBe("none");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(close).toHaveBeenCalledTimes(1);
  });
});
