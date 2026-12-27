#!/usr/bin/env node
/**
 * Prepare local UI assets for all four Speech Studio themes.
 *
 * Upstream: https://github.com/bartekl1/windows-ui-assets (Windows XP..11).
 * There is no original Windows 98 set upstream, so win98 deliberately uses the
 * closest XP files and records that choice. Controls, frames, gradients, and
 * missing states are local SVG/CSS assets and are identified as generated in
 * each theme's asset-manifest.json rather than presented as upstream files.
 */
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "dist", "win98-assets");
const CACHE = path.join(ROOT, "assets-src", "upstream");
const LEGACY_CACHE = path.join(ROOT, "assets-src", "win98");
const REPO = "bartekl1/windows-ui-assets";
const API = `https://api.github.com/repos/${REPO}`;
const USER_AGENT = "win98-speech-studio-asset-preparer";
const enc = (value) => value.split("/").map(encodeURIComponent).join("/");
const execFileAsync = promisify(execFile);

const ICON_IDS = {
  "icons/start.ico": 1001,
  "icons/folder.ico": 1003,
  "icons/computer.ico": 1004,
  "icons/speaker.ico": 1005,
  "icons/microphone.ico": 1006,
  "icons/play.ico": 1007,
  "icons/stop.ico": 1008,
  "icons/download.ico": 1009,
  "icons/settings.ico": 1010,
  "icons/info.ico": 1011,
  "icons/warning.ico": 10,
  "icons/error.ico": 11,
  "icons/close.ico": 12,
  "icons/minimize.ico": 13,
  "icons/maximize.ico": 14,
  "icons/restore.ico": 15,
  "icons/help.ico": 16,
  "icons/text.ico": 133,
  "icons/voice.ico": 134,
  "icons/music.ico": 135,
  "icons/star.ico": 137,
  "icons/search.ico": 138,
  "icons/save.ico": 139,
  "icons/open.ico": 140,
  "icons/new.ico": 141,
  "icons/cut.ico": 142,
  "icons/copy.ico": 143,
  "icons/paste.ico": 144,
  "icons/undo.ico": 145,
  "icons/redo.ico": 146,
  "icons/print.ico": 147,
};

const THEMES = [
  {
    id: "win98", label: "Windows 98", era: "Windows XP", dll: "shell32.dll",
    note: "Upstream has no original Win98 assets; XP is the closest available icon/cursor/sound set. Frames and controls are local fallbacks.",
    palette: { face: "#c0c0c0", light: "#dfdfdf", dark: "#808080", title: "#000080", title2: "#1084d0", accent: "#000080", text: "#000000", input: "#ffffff", task: "#c0c0c0" },
    cssVariables: { "--face": "#c0c0c0", "--face-light": "#dfdfdf", "--face-dark": "#808080", "--navy": "#000080", "--navy2": "#1084d0", "--desktop": "#008080", "--accent": "#000080", "--title-gradient": "linear-gradient(90deg,#000080,#1084d0)", "--window-radius": "0", "--button-radius": "0" },
  },
  {
    id: "xp", label: "Windows XP Luna", era: "Windows XP", dll: "shell32.dll",
    note: "Uses the upstream Windows XP icon, cursor, and sound sets; Luna gradients and control states have local CSS/SVG fallbacks.",
    palette: { face: "#ece9d8", light: "#ffffff", dark: "#aca899", title: "#0054e3", title2: "#3a93ff", accent: "#0054e3", text: "#000000", input: "#ffffff", task: "#174b8c" },
    cssVariables: { "--face": "#ece9d8", "--face-light": "#ffffff", "--face-dark": "#aca899", "--navy": "#0054e3", "--navy2": "#3a93ff", "--desktop": "#3a6ea5", "--accent": "#0054e3", "--title-gradient": "linear-gradient(180deg,#0997ff,#0054e3 88%,#003c9d)", "--window-radius": "8px 8px 0 0", "--button-radius": "3px 3px 0 0" },
  },
  {
    id: "7", label: "Windows 7 Aero", era: "Windows 7", dll: "imageres.dll",
    note: "Uses upstream Windows 7 icons, Aero cursors, and sounds; translucent frames, gradients, and states have local CSS/SVG fallbacks.",
    palette: { face: "#dceeff", light: "#ffffff", dark: "#8ba4b8", title: "#b8dcf5", title2: "#6ba3cd", accent: "#1c4f82", text: "#102a3a", input: "#ffffff", task: "#b8d6eb" },
    cssVariables: { "--face": "rgba(240,248,255,.72)", "--face-light": "rgba(255,255,255,.88)", "--face-dark": "#8ba4b8", "--navy": "#1c4f82", "--navy2": "#5b9bd5", "--desktop": "#2c5f7c", "--accent": "#1c4f82", "--backdrop-filter": "blur(18px)", "--window-radius": "5px 5px 0 0", "--button-radius": "3px" },
  },
  {
    id: "10", label: "Windows 10 Fluent", era: "Windows 10", dll: "imageres.dll.mun",
    note: "Uses upstream Windows 10 icons, cursors, and sounds; flat Fluent surfaces and rectangular control states have local CSS/SVG fallbacks.",
    palette: { face: "#f3f3f3", light: "#ffffff", dark: "#a0a0a0", title: "#0078d4", title2: "#0078d4", accent: "#0078d4", text: "#201f1e", input: "#ffffff", task: "#f3f3f3" },
    cssVariables: { "--face": "#f3f3f3", "--face-light": "#ffffff", "--face-dark": "#a0a0a0", "--navy": "#0078d4", "--navy2": "#0078d4", "--desktop": "#0078d4", "--accent": "#0078d4", "--title-gradient": "#0078d4", "--window-radius": "0", "--button-radius": "0" },
  },
];

const ASSET_VARIABLES = {
  "--window-frame": "frames/window-frame.svg",
  "--title-image": "gradients/titlebar.svg",
  "--taskbar-image": "gradients/taskbar.svg",
  "--button-image": "controls/button-normal.svg",
  "--button-hover-image": "controls/button-hover.svg",
  "--button-pressed-image": "controls/button-pressed.svg",
  "--input-image": "controls/input.svg",
  "--tab-image": "controls/tab-active.svg",
  "--scrollbar-image": "controls/scrollbar.svg",
  "--slider-image": "controls/slider.svg",
  "--cursor-arrow": "cursors/arrow.cur",
  "--cursor-beam": "cursors/beam.cur",
  "--cursor-busy": "cursors/busy.cur",
};

const SHELL32_ICON_IDS = new Set([1006, 1007, 1009, 1011, 11, 12, 13, 16]);

function upstreamFor(theme, logical) {
  const iconId = ICON_IDS[logical];
  if (iconId !== undefined) {
    // imageres does not contain a few shell32 icons in the Win7/10 sets.
    // Use the era's shell32 DLL for exactly those IDs, not another Windows era.
    const dll = SHELL32_ICON_IDS.has(iconId) && theme.id !== "win98" && theme.id !== "xp"
      ? theme.id === "10" ? "shell32.dll.mun" : "shell32.dll"
      : theme.dll;
    return `Icons/${theme.era}/ico/${dll}/ICON${iconId}_1.ico`;
  }
  const cursors = {
    "cursors/arrow.cur": theme.id === "win98" || theme.id === "xp" ? "arrow_m.cur" : "aero_arrow.cur",
    "cursors/beam.cur": "beam_m.cur",
    "cursors/busy.cur": "busy_m.cur",
    "cursors/working.ani": theme.id === "win98" || theme.id === "xp" ? "appstart.ani" : "aero_working.ani",
    "cursors/link.cur": theme.id === "win98" || theme.id === "xp" ? "wait_m.cur" : "aero_link.cur",
    "cursors/move.cur": theme.id === "win98" || theme.id === "xp" ? "move_m.cur" : "aero_move.cur",
  };
  if (cursors[logical]) return `Cursors/${theme.era}/${cursors[logical]}`;
  const sounds = {
    "sounds/start.wav": theme.era === "Windows XP" ? "Windows XP Start.wav" : "Windows Startup.wav",
    "sounds/error.wav": theme.era === "Windows XP" ? "Windows XP Error.wav" : "Windows Error.wav",
    "sounds/notify.wav": theme.era === "Windows XP" ? "Windows XP Notify.wav" : "Windows Notify.wav",
    "sounds/ding.wav": theme.era === "Windows XP" ? "Windows XP Ding.wav" : "Windows Ding.wav",
  };
  if (sounds[logical]) return `Sounds/${theme.era}/${sounds[logical]}`;
  throw new Error(`No upstream mapping for ${logical}`);
}

const DOWNLOAD_LOGICAL = [
  ...Object.keys(ICON_IDS),
  "cursors/arrow.cur", "cursors/beam.cur", "cursors/busy.cur", "cursors/working.ani", "cursors/link.cur", "cursors/move.cur",
  "sounds/start.wav", "sounds/error.wav", "sounds/notify.wav", "sounds/ding.wav",
];
const GENERATED_LOGICAL = [
  "frames/window-frame.svg", "gradients/titlebar.svg", "gradients/taskbar.svg",
  "controls/button-normal.svg", "controls/button-hover.svg", "controls/button-pressed.svg",
  "controls/input.svg", "controls/tab-active.svg", "controls/scrollbar.svg", "controls/slider.svg",
];

function fallbackSvg(label = "?", palette = THEMES[0].palette) {
  const text = String(label).replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "?";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="${palette.face}"/><rect x="1" y="1" width="14" height="14" fill="none" stroke="${palette.light}"/><text x="8" y="12" font-size="9" text-anchor="middle" font-family="monospace" fill="${palette.text}">${text}</text></svg>`;
}

function generatedSvg(logical, p) {
  const radius = p === THEMES[2].palette ? 3 : p === THEMES[1].palette ? 3 : 0;
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">`;
  const close = `</svg>`;
  if (logical === "frames/window-frame.svg") {
    const opacity = p === THEMES[2].palette ? ".72" : p === THEMES[0].palette || p === THEMES[3].palette ? "1" : ".92";
    return `${open}<rect x="1" y="1" width="318" height="198" fill="${p.face}" fill-opacity="${opacity}" stroke="${p.light}" stroke-width="2"/><rect x="4" y="4" width="312" height="192" fill="none" stroke="${p.dark}" stroke-width="1"/>${close}`;
  }
  if (logical === "gradients/titlebar.svg") {
    const direction = p === THEMES[0].palette ? 'x1="0" y1="0" x2="1" y2="0"' : 'x1="0" y1="0" x2="0" y2="1"';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="24"><defs><linearGradient id="g" ${direction}><stop stop-color="${p.title}"/><stop offset="1" stop-color="${p.title2}"/></linearGradient></defs><rect width="320" height="24" fill="url(#g)"/></svg>`;
  }
  if (logical === "gradients/taskbar.svg") {
    if (p === THEMES[3].palette || p === THEMES[0].palette) return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="28"><rect width="320" height="28" fill="${p.task}"/></svg>`;
    const start = p === THEMES[1].palette ? "#65b84d" : p.light;
    const end = p === THEMES[1].palette ? "#174b8c" : p.task;
    const opacity = p === THEMES[2].palette ? ".78" : "1";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="28"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${start}"/><stop offset="1" stop-color="${end}"/></linearGradient></defs><rect width="320" height="28" fill="url(#g)" fill-opacity="${opacity}"/></svg>`;
  }
  if (logical.startsWith("controls/button")) {
    const state = logical.includes("hover") ? p.light : logical.includes("pressed") ? p.dark : p.face;
    const stroke = logical.includes("pressed") ? p.accent : p.dark;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect x="1" y="1" width="30" height="22" rx="${radius}" fill="${state}" stroke="${stroke}"/></svg>`;
  }
  if (logical === "controls/input.svg") return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect x="1" y="1" width="30" height="22" fill="${p.input}" stroke="${p.dark}"/></svg>`;
  if (logical === "controls/tab-active.svg") return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="24"><path d="M1 23V5Q1 1 5 1H59Q63 1 63 5V23Z" fill="${p.input}" stroke="${p.dark}"/></svg>`;
  if (logical === "controls/scrollbar.svg") return `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="80"><rect x="1" y="1" width="12" height="78" fill="${p.dark}" stroke="${p.light}"/></svg>`;
  if (logical === "controls/slider.svg") return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="20"><rect x="2" y="1" width="12" height="18" fill="${p.accent}" stroke="${p.dark}"/></svg>`;
  return fallbackSvg(path.basename(logical), p);
}

function validAsset(logical, buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  const ext = path.extname(logical).toLowerCase();
  if (ext === ".ico") return buffer.readUInt16LE(0) === 0 && buffer.readUInt16LE(2) === 1;
  if (ext === ".cur") return buffer.readUInt16LE(0) === 0 && buffer.readUInt16LE(2) === 2;
  if (ext === ".ani" || ext === ".wav") return buffer.subarray(0, 4).toString("ascii") === "RIFF";
  return buffer.length > 0;
}

async function curlGet(url) {
  const { stdout } = await execFileAsync("curl", ["-fsSL", "--max-time", "30", "-H", "Accept: application/vnd.github.raw+json", "-H", `User-Agent: ${USER_AGENT}`, url], { encoding: "buffer", maxBuffer: 16 * 1024 * 1024 });
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
}

async function fetchFromGithub(upstream) {
  const url = `${API}/contents/${enc(upstream)}?ref=main`;
  try {
    const response = await fetch(url, { headers: { Accept: "application/vnd.github.raw+json", "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`GitHub API HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (error.cause?.code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || error.cause?.code === "UNABLE_TO_GET_ISSUER_CERT") return await curlGet(url);
    throw error;
  }
}

async function getAsset(theme, logical, upstream) {
  const cachedPath = path.join(CACHE, upstream);
  const candidates = [cachedPath];
  // Reuse the previous preparer's XP cache without treating it as Win98 upstream.
  if (theme.id === "win98" || theme.id === "xp") candidates.push(path.join(LEGACY_CACHE, logical));
  for (const candidate of candidates) {
    try {
      if (!existsSync(candidate)) continue;
      const cached = await fs.readFile(candidate);
      if (validAsset(logical, cached)) {
        if (candidate !== cachedPath) {
          await fs.mkdir(path.dirname(cachedPath), { recursive: true });
          await fs.writeFile(cachedPath, cached);
        }
        return { buffer: cached, cached: true };
      }
    } catch { /* A partial cache entry is downloaded again. */ }
  }
  const buffer = await fetchFromGithub(upstream);
  if (!validAsset(logical, buffer)) throw new Error("invalid file signature or empty file");
  await fs.mkdir(path.dirname(cachedPath), { recursive: true });
  await fs.writeFile(cachedPath, buffer);
  return { buffer, cached: false };
}

async function checkLicense() {
  let data;
  try {
    const response = await fetch(API, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return { spdx: null, url: null, note: `License check returned HTTP ${response.status}.` };
    data = await response.json();
  } catch (error) {
    if (error.cause?.code !== "UNABLE_TO_VERIFY_LEAF_SIGNATURE" && error.cause?.code !== "UNABLE_TO_GET_ISSUER_CERT") return { spdx: null, url: null, note: `License check unavailable: ${error.message}` };
    try {
      const { stdout } = await execFileAsync("curl", ["-fsSL", "--max-time", "15", API], { encoding: "utf8" });
      data = JSON.parse(stdout);
    } catch (curlError) { return { spdx: null, url: null, note: `License check unavailable: ${curlError.message}` }; }
  }
  const license = data.license;
  return license
    ? { spdx: license.spdx_id ?? null, url: license.url ?? null, note: "Upstream license metadata recorded; verify before redistribution." }
    : { spdx: null, url: null, note: "No license was declared by the upstream repository; verify redistribution terms before publishing." };
}

function resultFor(theme, logical, extra) {
  return { theme: theme.id, logical, ...extra };
}

async function main() {
  await fs.rm(OUT, { recursive: true, force: true });
  await fs.mkdir(OUT, { recursive: true });
  const jobs = THEMES.flatMap((theme) => DOWNLOAD_LOGICAL.map((logical) => ({ theme, logical, upstream: upstreamFor(theme, logical) })));
  const results = new Array(jobs.length);
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const index = next++;
      const { theme, logical, upstream } = jobs[index];
      const destination = path.join(OUT, theme.id, logical);
      try {
        const { buffer, cached } = await getAsset(theme, logical, upstream);
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.writeFile(destination, buffer);
        results[index] = resultFor(theme, logical, { ok: true, upstream, bytes: buffer.length, sha256: crypto.createHash("sha256").update(buffer).digest("hex"), cached, generated: false });
      } catch (error) {
        await fs.rm(destination, { force: true }).catch(() => undefined);
        const fallback = destination.replace(/\.(ico|cur|ani|wav)$/i, ".svg");
        await fs.mkdir(path.dirname(fallback), { recursive: true });
        await fs.writeFile(fallback, fallbackSvg(path.basename(logical), theme.palette));
        results[index] = resultFor(theme, logical, { ok: false, upstream, error: String(error.message || error), fallback: path.relative(path.join(OUT, theme.id), fallback) });
        console.warn(`[assets] MISS ${theme.id}/${logical} <- ${upstream} (${error.message}); SVG fallback written`);
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, () => worker()));

  for (const theme of THEMES) {
    for (const logical of GENERATED_LOGICAL) {
      const buffer = Buffer.from(generatedSvg(logical, theme.palette));
      const destination = path.join(OUT, theme.id, logical);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, buffer);
      results.push(resultFor(theme, logical, { ok: true, upstream: null, bytes: buffer.length, sha256: crypto.createHash("sha256").update(buffer).digest("hex"), cached: false, generated: true, fallback: "local SVG/CSS" }));
    }
  }

  const license = await checkLicense();
  const serialize = (result) => result.ok
    ? { ok: true, upstream: result.upstream, bytes: result.bytes, sha256: result.sha256, cached: result.cached, generated: result.generated, ...(result.fallback ? { fallback: result.fallback } : {}) }
    : { ok: false, upstream: result.upstream, error: result.error, fallback: result.fallback, fallbackKind: "SVG" };
  const rootFiles = {};
  for (const theme of THEMES) {
    const themeResults = results.filter((result) => result.theme === theme.id);
    const files = Object.fromEntries(themeResults.map((result) => [result.logical, serialize(result)]));
    const manifest = {
      theme: theme.id,
      label: theme.label,
      generatedAt: new Date().toISOString(),
      source: `https://github.com/${REPO}`,
      sourceEra: theme.era,
      sourceNote: theme.note,
      license,
      cssVariables: theme.cssVariables,
      assetVariables: ASSET_VARIABLES,
      fallback: { css: "fallback.css", svg: "fallback.svg", note: "Generated local SVG and CSS values cover missing frames, gradients, and states." },
      files,
    };
    const directory = path.join(OUT, theme.id);
    await fs.writeFile(path.join(directory, "asset-manifest.json"), JSON.stringify(manifest, null, 2));
    await fs.writeFile(path.join(directory, "fallback.svg"), fallbackSvg("?", theme.palette));
    await fs.writeFile(path.join(directory, "fallback.css"), `/* ${theme.label} local fallbacks. */\n:root[data-theme="${theme.id}"] { --cursor-arrow: auto; --cursor-beam: text; }\n`);
    for (const result of themeResults) rootFiles[`${theme.id}/${result.logical}`] = serialize(result);
  }
  const rootManifest = {
    generatedAt: new Date().toISOString(),
    source: `https://github.com/${REPO}`,
    sourceNote: "Upstream provides Windows XP..11 assets, not original Win98 assets. Every theme has its own manifest; generated controls are explicitly marked.",
    license,
    themes: Object.fromEntries(THEMES.map((theme) => [theme.id, { label: theme.label, manifest: `${theme.id}/asset-manifest.json`, sourceEra: theme.era }])),
    files: rootFiles,
  };
  await fs.writeFile(path.join(OUT, "asset-manifest.json"), JSON.stringify(rootManifest, null, 2));
  await fs.writeFile(path.join(OUT, "fallback.svg"), fallbackSvg());
  await fs.writeFile(path.join(OUT, "fallback.css"), "/* Local fallback for all themes. */\n.win98-asset-fallback { display:inline-block;width:16px;height:16px;background:#c0c0c0;border:1px outset #fff;color:#000;font:9px/14px monospace;text-align:center; }\n");

  const clientAssets = path.join(ROOT, "dist", "client", "win98-assets");
  if (existsSync(path.join(ROOT, "dist", "client"))) {
    await fs.rm(clientAssets, { recursive: true, force: true });
    await fs.cp(OUT, clientAssets, { recursive: true });
  }
  const downloaded = results.filter((result) => result.ok && !result.generated).length;
  const generated = results.filter((result) => result.generated).length;
  const failed = results.filter((result) => !result.ok).length;
  console.log(`[assets] done: ${downloaded} upstream/cached, ${generated} local generated, ${failed} fallback(s) -> ${OUT}`);
  if (failed > 0) console.warn("[assets] Build continues with generated fallbacks; inspect each theme manifest.");
}

main().catch((error) => {
  console.error("[assets] fatal:", error);
  process.exit(1);
});
