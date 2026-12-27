import { describe, expect, it } from "vitest";
import {
  STUDIO_STATE_KEY,
  STUDIO_THEME_KEY,
  defaultSnapshot,
  readStudioSnapshot,
  readTheme,
  writeStudioSnapshot,
  writeTheme,
  type StorageLike,
} from "../client/src/studio-state.js";
import type { Voice } from "../shared/types.js";

class MemoryStorage implements StorageLike {
  values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

const voice: Voice = {
  name: "en-US-AriaNeural",
  shortName: "en-US-AriaNeural",
  locale: "en-US",
  gender: "Female",
  voiceType: "Neural",
};

describe("studio persistence", () => {
  it("round-trips catalog, filters, prosody, text, tabs, and history", () => {
    const storage = new MemoryStorage();
    const snapshot = {
      ...defaultSnapshot(),
      voices: [voice],
      voiceSource: "edge" as const,
      voiceCachedAt: "2026-12-26T00:00:00.000Z",
      selectedVoice: voice.shortName,
      favorites: [voice.shortName],
      history: [voice.shortName, "en-GB-SoniaNeural"],
      mode: "multi" as const,
      filters: { query: "aria", locale: "en-US", gender: "Female", voiceType: "Neural", style: "general", favoritesOnly: true },
      rate: 25,
      pitch: -4,
      volume: 72,
      plainText: "Plain text",
      ssmlText: "<speak>SSML text</speak>",
      tab: "ssml" as const,
    };
    writeStudioSnapshot(storage, snapshot);
    expect(readStudioSnapshot(storage)).toEqual(snapshot);
    expect(JSON.parse(storage.getItem(STUDIO_STATE_KEY)!).tab).toBe("ssml");
  });

  it("migrates old preference keys without losing an empty saved list", () => {
    const storage = new MemoryStorage();
    storage.setItem("w98.favorites", JSON.stringify([voice.shortName]));
    storage.setItem("w98.history", JSON.stringify([voice.shortName]));
    storage.setItem("w98.mode", "multi");
    expect(readStudioSnapshot(storage).mode).toBe("multi");
    expect(readStudioSnapshot(storage).favorites).toEqual([voice.shortName]);
    const snapshot = { ...defaultSnapshot(), favorites: [], history: [] };
    writeStudioSnapshot(storage, snapshot);
    expect(readStudioSnapshot(storage).favorites).toEqual([]);
    expect(readStudioSnapshot(storage).history).toEqual([]);
  });

  it("sanitizes malformed values and validates the theme key", () => {
    const storage = new MemoryStorage();
    storage.setItem(STUDIO_STATE_KEY, "not json");
    storage.setItem(STUDIO_THEME_KEY, "unknown");
    expect(readStudioSnapshot(storage)).toEqual(defaultSnapshot());
    expect(readTheme(storage)).toBe("win98");
    writeTheme(storage, "7");
    expect(readTheme(storage)).toBe("7");
    storage.setItem(STUDIO_STATE_KEY, JSON.stringify({ rate: 999, volume: -2, tab: "other", voices: [{ shortName: "ok" }] }));
    const restored = readStudioSnapshot(storage);
    expect(restored.rate).toBe(100);
    expect(restored.volume).toBe(0);
    expect(restored.tab).toBe("plain");
    expect(restored.voices[0].shortName).toBe("ok");
  });
});
