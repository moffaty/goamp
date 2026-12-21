import { invoke } from "@tauri-apps/api/core";

let cached = false;

/** The last known seeding state, for UI that must answer right away (the menu). */
export function isSeedEnabledCached(): boolean {
  return cached;
}

/** Whether P2P seeding of downloaded tracks is enabled (default off). */
export async function getSeedEnabled(): Promise<boolean> {
  cached = !!(await invoke("get_seed_enabled"));
  return cached;
}

/** Enable/disable P2P seeding of downloaded tracks (persisted). */
export async function setSeedEnabled(enabled: boolean): Promise<void> {
  cached = enabled;
  await invoke("set_seed_enabled", { enabled });
}
