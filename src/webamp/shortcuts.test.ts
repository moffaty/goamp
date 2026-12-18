import { describe, it, expect, vi, afterEach } from "vitest";
import { parseKeys, matchesShortcut, bindShortcuts } from "./shortcuts";

const press = (init: KeyboardEventInit, target: EventTarget = document.body) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};

describe("parseKeys", () => {
  it("maps letters, digits and named keys to KeyboardEvent.code", () => {
    expect(parseKeys("Ctrl+Shift+O")).toEqual({ ctrl: true, shift: true, alt: false, code: "KeyO" });
    expect(parseKeys("Ctrl+1").code).toBe("Digit1");
    expect(parseKeys("Ctrl+Shift+`").code).toBe("Backquote");
    expect(parseKeys("L")).toEqual({ ctrl: false, shift: false, alt: false, code: "KeyL" });
  });
});

describe("matchesShortcut", () => {
  it("matches the physical key, so a Russian layout still works", () => {
    // Ctrl+O on a Russian layout: key is "щ", code stays KeyO.
    const e = new KeyboardEvent("keydown", { key: "щ", code: "KeyO", ctrlKey: true });
    expect(matchesShortcut(e, "Ctrl+O")).toBe(true);
  });

  it("treats Cmd as Ctrl", () => {
    const e = new KeyboardEvent("keydown", { code: "KeyY", metaKey: true });
    expect(matchesShortcut(e, "Ctrl+Y")).toBe(true);
  });

  it("requires the exact modifiers", () => {
    const e = new KeyboardEvent("keydown", { code: "KeyO", ctrlKey: true, shiftKey: true });
    expect(matchesShortcut(e, "Ctrl+O")).toBe(false);
    expect(matchesShortcut(e, "Ctrl+Shift+O")).toBe(true);
  });
});

describe("bindShortcuts", () => {
  let unbind: (() => void) | null = null;
  afterEach(() => {
    unbind?.();
    unbind = null;
    document.querySelectorAll("input").forEach((i) => i.remove());
  });

  it("runs the matching command and prevents the default action", () => {
    const run = vi.fn();
    unbind = bindShortcuts(() => [{ keys: "Ctrl+M", run }]);
    const e = press({ code: "KeyM", ctrlKey: true });
    expect(run).toHaveBeenCalledOnce();
    expect(e.defaultPrevented).toBe(true);
  });

  it("ignores key repeat", () => {
    const run = vi.fn();
    unbind = bindShortcuts(() => [{ keys: "Ctrl+M", run }]);
    press({ code: "KeyM", ctrlKey: true, repeat: true });
    expect(run).not.toHaveBeenCalled();
  });

  it("leaves plain keys alone while the user types, but not Ctrl shortcuts", () => {
    const plain = vi.fn();
    const ctrl = vi.fn();
    unbind = bindShortcuts(() => [
      { keys: "M", run: plain },
      { keys: "Ctrl+Y", run: ctrl },
    ]);
    const input = document.createElement("input");
    document.body.appendChild(input);
    press({ code: "KeyM" }, input);
    press({ code: "KeyY", ctrlKey: true }, input);
    expect(plain).not.toHaveBeenCalled();
    expect(ctrl).toHaveBeenCalledOnce();
  });

  it("stops listening after unbind", () => {
    const run = vi.fn();
    bindShortcuts(() => [{ keys: "Ctrl+M", run }])();
    press({ code: "KeyM", ctrlKey: true });
    expect(run).not.toHaveBeenCalled();
  });
});
