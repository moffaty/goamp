import { it, expect, vi } from "vitest";

vi.mock("./skin-window", () => ({ layerZoom: () => 1 }));
import { initPlayerPosition, rememberInstead } from "./player-position";

it("remembers the player own place while it stands aside for a window", () => {
  vi.useFakeTimers();
  localStorage.clear();
  let state = { windows: { genWindows: { main: { position: { x: 300, y: 100 } } } } };
  let changed = () => {};
  const move = (x: number) => { state = { windows: { genWindows: { main: { position: { x, y: 100 } } } } }; changed(); };
  initPlayerPosition({ store: { getState: () => state, dispatch: vi.fn(), subscribe: (cb: () => void) => { changed = cb; return () => {}; } } });
  const kept = () => JSON.parse(localStorage.getItem("goamp:player-position") ?? "null")?.main.x;
  rememberInstead(() => ({ main: { x: 300, y: 100 } }));
  move(10);
  vi.advanceTimersByTime(1000);
  expect(kept()).not.toBe(10);
  rememberInstead(null);
  move(200);
  vi.advanceTimersByTime(1000);
  expect(kept()).toBe(200);
  vi.useRealTimers();
});
