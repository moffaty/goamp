import { invoke } from "@tauri-apps/api/core";

export interface FeatureFlag {
  key: string;
  enabled: boolean;
  description: string;
}

export async function featureFlagsList(): Promise<FeatureFlag[]> {
  return invoke("feature_flags_list");
}

export async function featureFlagsSet(
  key: string,
  enabled: boolean,
): Promise<void> {
  return invoke("feature_flags_set", { key, enabled });
}

export async function featureFlagGet(key: string): Promise<boolean> {
  return invoke("feature_flag_get", { key });
}

/** Sent on `window` after a switch changed, so running features read it again. */
export const FLAGS_CHANGED = "goamp:flags-changed";
