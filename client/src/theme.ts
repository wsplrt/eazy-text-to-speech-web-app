import { appUrl } from "./paths.js";
import { isTheme, readTheme, writeTheme, type StorageLike, type Theme } from "./studio-state.js";

const manifestRequests = new Map<Theme, Promise<unknown>>();
const managedVariables = new Set<string>();

function browserStorage(): StorageLike | undefined {
  try { return typeof window !== "undefined" ? window.localStorage : undefined; } catch { return undefined; }
}

export function currentTheme(): Theme {
  if (typeof document !== "undefined") {
    const value = document.documentElement.dataset.theme;
    if (isTheme(value)) return value;
  }
  return readTheme(browserStorage());
}

interface ThemeManifest {
  theme?: unknown;
  cssVariables?: unknown;
  assetVariables?: unknown;
  files?: unknown;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

async function loadManifest(theme: Theme): Promise<ThemeManifest | null> {
  const existing = manifestRequests.get(theme);
  if (existing) return await existing as ThemeManifest | null;
  const request = (async () => {
    try {
      const response = await fetch(appUrl(`win98-assets/${theme}/asset-manifest.json`));
      if (!response.ok) return null;
      return await response.json() as ThemeManifest;
    } catch {
      return null;
    }
  })();
  manifestRequests.set(theme, request);
  const result = await request;
  if (!result) manifestRequests.delete(theme);
  return result;
}

function clearManagedVariables(): void {
  if (typeof document === "undefined") return;
  for (const name of managedVariables) document.documentElement.style.removeProperty(name);
  managedVariables.clear();
}

function setManagedVariable(name: string, value: string): void {
  if (typeof document === "undefined") return;
  document.documentElement.style.setProperty(name, value);
  managedVariables.add(name);
}

function applyManifest(theme: Theme, manifest: ThemeManifest | null): void {
  if (currentTheme() !== theme || typeof document === "undefined") return;
  const variables = record(manifest?.cssVariables);
  for (const [name, value] of Object.entries(variables)) {
    if (name.startsWith("--") && typeof value === "string") setManagedVariable(name, value);
  }
  const assets = record(manifest?.assetVariables);
  const files = record(manifest?.files);
  for (const [name, logical] of Object.entries(assets)) {
    if (!name.startsWith("--") || typeof logical !== "string") continue;
    const file = record(files[logical]);
    if (file.ok !== true) continue;
    const url = appUrl(`win98-assets/${theme}/${logical}`);
    setManagedVariable(name, `url("${url.replace(/"/g, "%22")}")`);
  }
}

/** Apply a theme immediately, then enrich CSS from its local manifest. */
export function applyTheme(theme: Theme, storage: StorageLike | undefined = browserStorage()): void {
  if (!isTheme(theme)) return;
  writeTheme(storage, theme);
  clearManagedVariables();
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
    if (document.body) document.body.dataset.theme = theme;
    document.dispatchEvent(new CustomEvent("speech-studio-theme-change", { detail: { theme } }));
  }
  void loadManifest(theme).then((manifest) => applyManifest(theme, manifest));
}

export function setTheme(theme: Theme, storage?: StorageLike): void {
  applyTheme(theme, storage);
}
