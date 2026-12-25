// Setting ranges, defaults and server-side validation (never trust the client)
import { RoomSettings } from "./types";

export const SETTING_RANGES = {
  maxPlayers: { min: 2, max: 20 },
  rounds: { min: 2, max: 10 },
  drawTime: { min: 15, max: 240 },
  wordCount: { min: 1, max: 5 },
  hints: { min: 0, max: 5 },
  lang: { min: 0, max: 27 }, // original #item-settings-language:28 options
  wordMode: { min: 0, max: 2 }, // normal / hidden / combination
} as const;

export const DEFAULT_SETTINGS: RoomSettings = {
  maxPlayers: 8,
  rounds: 3,
  drawTime: 80,
  wordCount: 3,
  hints: 2,
  lang: 0,
  wordMode: 0,
  customWordsonly: false,
};

export type SettingKey = keyof RoomSettings;

// accept only in-range integers for known keys; missing keys fall back to defaults
export function validateSettings(
  input?: Partial<Record<string, unknown>>,
): { settings: RoomSettings; error?: string } {
  const settings: RoomSettings = { ...DEFAULT_SETTINGS };
  if (input == null) return { settings };
  if (typeof input !== "object" || Array.isArray(input)) {
    return { settings, error: "Invalid settings" };
  }
  const rangeKeys = Object.keys(SETTING_RANGES) as (keyof typeof SETTING_RANGES)[];
  for (const key of rangeKeys) {
    if (!(key in input)) continue;
    const value = input[key];
    const { min, max } = SETTING_RANGES[key];
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < min ||
      value > max
    ) {
      return {
        settings,
        error: `${key} must be a whole number between ${min} and ${max}`,
      };
    }
    settings[key] = value;
  }
  // the only boolean setting: "custom words only" checkbox
  if ("customWordsonly" in input) {
    const value = input.customWordsonly;
    if (typeof value !== "boolean") {
      return { settings, error: "customWordsonly must be true or false" };
    }
    settings.customWordsonly = value;
  }
  return { settings };
}
