import type { Voice } from "../../shared/types.js";

export const STUDIO_STATE_KEY = "speech_studio_state";
export const STUDIO_THEME_KEY = "speech_studio_theme";
export const THEMES = ["win98", "xp", "7", "10"] as const;
export type Theme = (typeof THEMES)[number];
export type EditorTab = "plain" | "ssml";
export type WindowMode = "classic" | "multi";

/** The small storage surface used here keeps persistence testable in Node. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface StudioFilters {
  query: string;
  locale: string;
  gender: string;
  voiceType: string;
  style: string;
  favoritesOnly: boolean;
}

export interface StudioSnapshot {
  version: 1;
  voices: Voice[];
  voiceSource: string;
  voiceCachedAt: string;
  selectedVoice: string;
  compareVoice: string;
  favorites: string[];
  history: string[];
  mode: WindowMode;
  filters: StudioFilters;
  rate: number;
  pitch: number;
  volume: number;
  plainText: string;
  ssmlText: string;
  tab: EditorTab;
}

export function defaultSnapshot(): StudioSnapshot {
  return {
    version: 1,
    voices: [],
    voiceSource: "",
    voiceCachedAt: "",
    selectedVoice: "en-US-AriaNeural",
    compareVoice: "",
    favorites: [],
    history: [],
    mode: "classic",
    filters: { query: "", locale: "", gender: "", voiceType: "all", style: "general", favoritesOnly: false },
    rate: 0,
    pitch: 0,
    volume: 100,
    plainText: "",
    ssmlText: "",
    tab: "plain",
  };
}

function get(storage: StorageLike | undefined, key: string): string | null {
  try { return storage?.getItem(key) ?? null; } catch { return null; }
}

function set(storage: StorageLike | undefined, key: string, value: string): void {
  try { storage?.setItem(key, value); } catch { /* Storage can be disabled or full. */ }
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function number(value: unknown, fallback: number, min: number, max: number): number {
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function boolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function normalizeVoice(value: unknown): Voice | null {
  const row = object(value);
  const shortName = text(row.shortName) || text(row.name);
  if (!shortName) return null;
  return {
    ...row,
    name: text(row.name, shortName),
    shortName,
    locale: text(row.locale),
    gender: text(row.gender),
    voiceType: text(row.voiceType, "Standard"),
    ...(typeof row.supported === "boolean" ? { supported: row.supported } : {}),
    ...(Array.isArray(row.styleList) ? { styleList: strings(row.styleList) } : {}),
  } as Voice;
}

function parseJson(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try { return object(JSON.parse(raw)); } catch { return {}; }
}

function parseValue(raw: string | null): unknown {
  if (!raw) return null;
  try { return JSON.parse(raw) as unknown; } catch { return null; }
}

function legacyArray(storage: StorageLike | undefined, key: string): string[] {
  return strings(parseValue(get(storage, key)));
}

/**
 * Read and sanitize the complete studio snapshot. Old w98.* preference keys are
 * migrated once; a malformed value never prevents the UI from starting.
 */
export function readStudioSnapshot(storage?: StorageLike): StudioSnapshot {
  const base = defaultSnapshot();
  const saved = parseJson(get(storage, STUDIO_STATE_KEY));
  const filters = object(saved.filters);
  const legacyMode = text(get(storage, "w98.mode"), base.mode);
  const favorites = Array.isArray(saved.favorites)
    ? strings(saved.favorites)
    : legacyArray(storage, "w98.favorites");
  const history = Array.isArray(saved.history)
    ? strings(saved.history)
    : legacyArray(storage, "w98.history");
  const voices = Array.isArray(saved.voices)
    ? saved.voices.map(normalizeVoice).filter((voice): voice is Voice => voice !== null).slice(0, 1000)
    : [];
  return {
    ...base,
    voices,
    voiceSource: text(saved.voiceSource),
    voiceCachedAt: text(saved.voiceCachedAt),
    selectedVoice: text(saved.selectedVoice, base.selectedVoice),
    compareVoice: text(saved.compareVoice),
    favorites: [...new Set(favorites)].slice(0, 1000),
    history: [...new Set(history)].slice(0, 20),
    mode: saved.mode === "multi" || saved.mode === "classic"
      ? saved.mode
      : legacyMode === "multi" ? "multi" : "classic",
    filters: {
      query: text(filters.query),
      locale: text(filters.locale),
      gender: text(filters.gender),
      voiceType: text(filters.voiceType, "all"),
      style: text(filters.style, "general"),
      favoritesOnly: boolean(filters.favoritesOnly),
    },
    rate: number(saved.rate, base.rate, -100, 100),
    pitch: number(saved.pitch, base.pitch, -50, 50),
    volume: number(saved.volume, base.volume, 0, 100),
    plainText: text(saved.plainText, text(saved.editorText)),
    ssmlText: text(saved.ssmlText),
    tab: saved.tab === "ssml" ? "ssml" : "plain",
  };
}

export function writeStudioSnapshot(storage: StorageLike | undefined, snapshot: StudioSnapshot): void {
  set(storage, STUDIO_STATE_KEY, JSON.stringify(snapshot));
  // Keep the old keys in sync for users downgrading to an earlier build.
  set(storage, "w98.favorites", JSON.stringify(snapshot.favorites));
  set(storage, "w98.history", JSON.stringify(snapshot.history));
  set(storage, "w98.mode", snapshot.mode);
}

export function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value);
}

export function readTheme(storage?: StorageLike): Theme {
  const value = get(storage, STUDIO_THEME_KEY);
  return isTheme(value) ? value : "win98";
}

export function writeTheme(storage: StorageLike | undefined, theme: Theme): void {
  set(storage, STUDIO_THEME_KEY, theme);
}
