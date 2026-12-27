import "./win98.css";
import { createWindow, getWindow, focusWindow, assetUrl, SVG_FALLBACK } from "./windows.js";
import { showError, showWarning, showInfo, showDialog, escapeHtml } from "./dialogs.js";
import { fetchHealth, fetchVoices, synthesize, batchExport, idbGet, idbSet, downloadBlob, ApiError } from "./api.js";
import { mergeEdgeAudioBlobs } from "./audio.js";
import { buildEdgeSsml, chunkText, estimateDurationSec, breakTag, wrapProsody, emphasisTag, validateSsml, escapeXml } from "../../shared/ssml.js";
import { filterVoices, listLocales, isNeural, isHD } from "../../shared/voices.js";
import type { Voice } from "../../shared/types.js";
import { applyTheme, currentTheme } from "./theme.js";
import {
  THEMES,
  readStudioSnapshot,
  readTheme,
  writeStudioSnapshot,
  type EditorTab,
  type StudioFilters,
  type StudioSnapshot,
  type StorageLike,
  type Theme,
  type WindowMode,
} from "./studio-state.js";

/* ================= persistent state ================= */
function browserStorage(): StorageLike | undefined {
  try { return typeof window !== "undefined" ? window.localStorage : undefined; } catch { return undefined; }
}

const initial = readStudioSnapshot(browserStorage());
const state = {
  voices: initial.voices as Voice[],
  voiceSource: initial.voiceSource,
  voiceCachedAt: initial.voiceCachedAt,
  selectedVoice: initial.selectedVoice,
  compareVoice: initial.compareVoice,
  favorites: new Set<string>(initial.favorites),
  history: initial.history,
  mode: initial.mode as WindowMode,
  filters: { ...initial.filters } as StudioFilters,
  rate: initial.rate,
  pitch: initial.pitch,
  volume: initial.volume,
  plainText: initial.plainText,
  ssmlText: initial.ssmlText,
  format: "mp3" as const,
  tab: initial.tab as EditorTab,
  abort: null as AbortController | null,
  voiceRequest: null as Promise<void> | null,
  lastBlob: null as Blob | null,
  lastFilename: "speech.mp3",
  lastUrl: null as string | null,
};

function snapshot(): StudioSnapshot {
  return {
    version: 1,
    voices: state.voices,
    voiceSource: state.voiceSource,
    voiceCachedAt: state.voiceCachedAt,
    selectedVoice: state.selectedVoice,
    compareVoice: state.compareVoice,
    favorites: [...state.favorites],
    history: state.history.slice(0, 20),
    mode: state.mode,
    filters: { ...state.filters },
    rate: state.rate,
    pitch: state.pitch,
    volume: state.volume,
    plainText: state.plainText,
    ssmlText: state.ssmlText,
    tab: state.tab,
  };
}

function persistState(): void {
  writeStudioSnapshot(browserStorage(), snapshot());
}

function savePrefs(): void {
  captureUiState();
  persistState();
}

function flash(msg: string) {
  const el = document.getElementById("flash");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 3500);
}

function errText(e: unknown): string {
  if (e instanceof ApiError) return `${e.message} (code: ${e.code})`;
  if (e instanceof Error) return e.message;
  return String(e);
}

/** Copy the live controls into the snapshot before a close or a re-render. */
function captureUiState(): void {
  if (!getWindow("main")) return;
  const editor = document.getElementById("editor") as HTMLTextAreaElement | null;
  if (editor) {
    if (state.tab === "ssml") state.ssmlText = editor.value;
    else state.plainText = editor.value;
  }
  const query = document.getElementById("f-query") as HTMLInputElement | null;
  const locale = document.getElementById("f-locale") as HTMLSelectElement | null;
  const gender = document.getElementById("f-gender") as HTMLSelectElement | null;
  const voiceType = document.getElementById("f-type") as HTMLSelectElement | null;
  const style = document.getElementById("f-style") as HTMLSelectElement | null;
  const favoritesOnly = document.getElementById("f-fav") as HTMLInputElement | null;
  if (query) state.filters.query = query.value;
  if (locale) state.filters.locale = locale.value;
  if (gender) state.filters.gender = gender.value;
  if (voiceType) state.filters.voiceType = voiceType.value;
  if (style) state.filters.style = style.value;
  if (favoritesOnly) state.filters.favoritesOnly = favoritesOnly.checked;
  const rate = document.getElementById("p-rate") as HTMLInputElement | null;
  const pitch = document.getElementById("p-pitch") as HTMLInputElement | null;
  const volume = document.getElementById("p-volume") as HTMLInputElement | null;
  if (rate) state.rate = Number(rate.value);
  if (pitch) state.pitch = Number(pitch.value);
  if (volume) state.volume = Number(volume.value);
}

function refreshThemeAssets(): void {
  const theme = currentTheme();
  document.querySelectorAll<HTMLImageElement>("img").forEach((img) => {
    let logical = img.dataset.win98Asset ?? "";
    if (!logical) {
      const src = img.getAttribute("src") ?? "";
      const marker = "win98-assets/";
      const at = src.indexOf(marker);
      if (at < 0) return;
      const rest = src.slice(at + marker.length);
      const slash = rest.indexOf("/");
      if (slash < 0) return;
      // Discard the old theme directory, retaining icons/... or cursors/....
      logical = rest.slice(slash + 1);
    }
    if (logical) {
      img.onerror = () => {
        img.onerror = null;
        img.src = SVG_FALLBACK("S");
      };
      img.src = assetUrl(logical);
    }
  });
  document.querySelectorAll<HTMLSelectElement>("#theme-select, #theme-dialog-select").forEach((select) => {
    select.value = theme;
  });
}

function changeTheme(theme: Theme): void {
  // applyTheme emits the change event; the boot listener rebinds all images.
  applyTheme(theme);
  flash(`Theme: ${theme === "win98" ? "Windows 98" : theme === "xp" ? "Windows XP Luna" : theme === "7" ? "Windows 7 Aero" : "Windows 10 Fluent"}`);
}

/* ================= desktop & taskbar ================= */
function openMainWindow(): void {
  if (getWindow("main")) focusWindow("main");
  else {
    buildMainWindow();
    void loadVoices();
  }
}

function buildDesktop() {
  const icons = document.getElementById("desktop-icons")!;
  const defs = [
    { icon: "icons/speaker.ico", label: "Speech Studio", action: () => openMainWindow() },
    { icon: "icons/computer.ico", label: "My Computer", action: () => showInfo("This is a demo desktop. The real work happens in Speech Studio.") },
    { icon: "icons/folder.ico", label: "My Documents", action: () => showInfo("Favorites and history are stored in your browser (localStorage).") },
  ];
  for (const d of defs) {
    const b = document.createElement("button");
    b.className = "desk-icon";
    b.innerHTML = `<img data-win98-asset="${d.icon}" src="${assetUrl(d.icon)}" onerror="this.onerror=null;this.src='${SVG_FALLBACK("I")}'" alt=""><span>${d.label}</span>`;
    b.addEventListener("dblclick", d.action);
    b.addEventListener("click", d.action);
    icons.appendChild(b);
  }

  // clock
  const tick = () => {
    const el = document.getElementById("tray-clock")!;
    el.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };
  tick();
  setInterval(tick, 15_000);

  // start menu
  const startBtn = document.getElementById("start-btn")!;
  const menu = document.getElementById("start-menu")!;
  const items = [
    { icon: "icons/speaker.ico", label: "Speech Studio", action: () => openMainWindow() },
    { icon: "icons/settings.ico", label: "Connection / Diagnostics", action: () => openDiagnostics() },
    { icon: "icons/settings.ico", label: "Theme / Settings", action: () => openThemeSettings() },
    { icon: "icons/info.ico", label: "About", action: () => openAbout() },
  ];
  menu.innerHTML = items.map((i, idx) => `<button data-i="${idx}"><img data-win98-asset="${i.icon}" src="${assetUrl(i.icon)}" onerror="this.onerror=null;this.src='${SVG_FALLBACK("S")}'" alt="">${i.label}</button>`).join("");
  menu.querySelectorAll("button").forEach((b) => {
    b.addEventListener("click", () => {
      menu.classList.remove("open");
      startBtn.classList.remove("pressed");
      items[Number((b as HTMLElement).dataset.i)].action();
    });
  });
  startBtn.addEventListener("click", () => {
    menu.classList.toggle("open");
    startBtn.classList.toggle("pressed", menu.classList.contains("open"));
  });
  document.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).closest("#start-menu") && !(e.target as HTMLElement).closest("#start-btn")) {
      menu.classList.remove("open");
      startBtn.classList.remove("pressed");
    }
  });
}

async function refreshHealth() {
  const dot = document.querySelector("#tray-edge .dot") as HTMLElement | null;
  const label = document.getElementById("tray-edge");
  const text = document.getElementById("tray-edge-label");
  try {
    const h = await fetchHealth();
    if (dot) dot.className = `dot ${h.ok ? "ok" : "bad"}`;
    if (text) text.textContent = h.ok ? "Edge Neural TTS" : "Edge: check cache/runtime";
    if (label) label.title = h.ok ? "Microsoft Edge Read Aloud; no API key or account required" : "Edge runtime or cache is not ready";
  } catch {
    if (dot) dot.className = "dot unknown";
    if (text) text.textContent = "Edge: ?";
  }
}

/* ================= main window ================= */
function buildMainWindow() {
  const win = createWindow({
    id: "main",
    title: "Speech Studio",
    icon: "icons/speaker.ico",
    width: Math.min(1080, window.innerWidth - 24),
    height: Math.min(640, window.innerHeight - 60),
    left: 12,
    top: 8,
    maximized: state.mode === "classic",
    onClose: handleMainWindowClose,
  });
  const body = win.el.querySelector(".win-body") as HTMLElement;
  const status = win.el.querySelector(".win-statusbar") as HTMLElement;

  body.innerHTML = `
    <div style="display:flex;flex-direction:column;flex:1;min-height:0">
      <div class="win-menubar" id="menubar"></div>
      <div class="win-toolbar" id="toolbar"></div>
      <div class="cols" style="padding:4px 0">
        <div class="col-voices">
          <fieldset>
            <legend>Voice Catalog</legend>
            <div class="filters">
              <input type="search" id="f-query" placeholder="Search voices…" />
              <select id="f-locale"><option value="">All languages</option></select>
              <select id="f-gender"><option value="">All genders</option><option>Female</option><option>Male</option></select>
              <select id="f-type"><option value="all">Neural + HD + Standard</option><option value="Neural">Neural only</option><option value="HD">HD only</option><option value="Standard">Standard only</option></select>
              <select id="f-style" disabled title="Edge does not expose legacy speaking styles"><option value="general">Styles unavailable</option></select>
              <label><input type="checkbox" id="f-fav" /> Favorites only</label>
            </div>
            <select id="f-history" title="Recent voices" aria-label="Recent voices"><option value="">Recent voices</option></select>
          </fieldset>
          <div class="voice-list" id="voice-list" role="listbox" aria-label="Voices"></div>
          <div style="display:flex;gap:4px">
            <button class="btn98" id="btn-preview">▶ Preview</button>
            <button class="btn98" id="btn-compare">A/B Compare</button>
            <button class="btn98" id="btn-reload">⟳ Reload</button>
          </div>
        </div>
        <div class="col-main">
          <div class="tabs">
            <button class="tab active" data-tab="plain">Plain Text</button>
            <button class="tab" data-tab="ssml">SSML</button>
          </div>
          <div class="tabpage">
            <textarea class="editor" id="editor" spellcheck="false" placeholder="Type or paste text to speak…"></textarea>
          </div>
          <div class="counters" id="counters"></div>
          <div class="tagbar" id="tagbar"></div>
          <div class="presets" id="presets"></div>
          <fieldset>
            <legend>Synthesis Parameters</legend>
            <div class="params">
              <span class="p">Rate <input type="range" id="p-rate" min="-100" max="100" value="0" /> <output id="o-rate">0%</output></span>
              <span class="p">Pitch <input type="range" id="p-pitch" min="-50" max="50" value="0" /> <output id="o-pitch">0st</output></span>
              <span class="p">Volume <input type="range" id="p-volume" min="0" max="100" value="100" /> <output id="o-volume">100%</output></span>
              <span class="p">Style <select id="p-style" disabled title="Legacy speaking styles are not used by Edge"><option value="general">general</option></select></span>
              <span class="p">Degree <input type="range" id="p-degree" min="0.01" max="2" step="0.01" value="1" disabled /> <output id="o-degree">1</output></span>
              <span class="p">Format <select id="p-format"><option value="mp3">MP3 (Edge)</option></select></span>
            </div>
          </fieldset>
          <div class="player">
            <button class="btn98 primary" id="btn-speak">▶ Speak</button>
            <button class="btn98" id="btn-stop" disabled>■ Stop</button>
            <button class="btn98" id="btn-download" disabled>⬇ Download</button>
            <button class="btn98" id="btn-batch">📦 Batch Export</button>
            <audio id="player" controls></audio>
          </div>
          <progress id="progress" value="0" max="100" hidden></progress>
        </div>
      </div>
    </div>`;

  // Hydrate every control from the persistent snapshot before wiring events.
  const editor = document.getElementById("editor") as HTMLTextAreaElement;
  editor.value = state.tab === "ssml" ? state.ssmlText : state.plainText;
  const setValue = (id: string, value: string | number) => {
    const control = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (control) control.value = String(value);
  };
  setValue("f-query", state.filters.query);
  setValue("f-gender", state.filters.gender);
  setValue("f-type", state.filters.voiceType);
  setValue("f-style", state.filters.style);
  setValue("p-rate", state.rate);
  setValue("p-pitch", state.pitch);
  setValue("p-volume", state.volume);
  const favoritesOnly = document.getElementById("f-fav") as HTMLInputElement;
  favoritesOnly.checked = state.filters.favoritesOnly;
  syncVoiceOptions();
  setValue("f-locale", state.filters.locale);
  win.el.querySelectorAll<HTMLElement>(".tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === state.tab);
  });

  status.innerHTML = `<span class="status-panel" id="st-voice">Voice: ${escapeHtml(state.selectedVoice)}</span><span class="status-panel" id="st-msg" style="flex:1">${state.voices.length ? `Cached voices: ${state.voices.length}` : "Ready"}</span><span class="status-panel" id="st-cache">Cache: —</span>`;

  buildMenubar(win.el);
  buildToolbar(win.el);
  wireControls(win.el);
  syncStyleOptions();
  renderHistory();
  renderVoices();
  updateCounters();
  const download = document.getElementById("btn-download") as HTMLButtonElement | null;
  if (download) download.disabled = !state.lastBlob;
  attachLastAudio();
  return win;
}

function buildMenubar(winEl: HTMLElement) {
  const bar = winEl.querySelector("#menubar")!;
  const menus: Record<string, { label: string; action: () => void }[]> = {
    File: [
      { label: "New", action: () => setEditorText("") },
      { label: "Download last audio", action: () => downloadLast() },
      { label: "Batch export (server)", action: () => doBatchExport() },
    ],
    Edit: [
      { label: "Copy SSML", action: () => copySsml() },
      { label: "Clear editor", action: () => setEditorText("") },
    ],
    Voices: [
      { label: "Reload voices", action: () => { void loadVoices(true); } },
      { label: "Show favorites only", action: () => {
        const favorites = document.getElementById("f-fav") as HTMLInputElement | null;
        if (favorites) favorites.checked = true;
        state.filters.favoritesOnly = true;
        savePrefs();
        renderVoices();
      } },
    ],
    View: [
      ...THEMES.map((theme) => ({ label: `Theme: ${theme === "win98" ? "Windows 98" : theme === "xp" ? "Windows XP Luna" : theme === "7" ? "Windows 7 Aero" : "Windows 10 Fluent"}`, action: () => changeTheme(theme) })),
      { label: "Theme / Settings…", action: () => openThemeSettings() },
    ],
    SSML: [
      { label: "SSML Inspector", action: () => openSsmlInspector() },
      { label: "Validate SSML", action: () => validateCurrentSsml(true) },
    ],
    Help: [
      { label: "Connection / Diagnostics", action: () => openDiagnostics() },
      { label: "Audio Format", action: () => openAudioFormat() },
      { label: "About", action: () => openAbout() },
    ],
  };
  for (const [name, items] of Object.entries(menus)) {
    const wrap = document.createElement("div");
    wrap.className = "menu-item";
    wrap.textContent = name;
    wrap.addEventListener("click", (e) => {
      e.stopPropagation();
      document.querySelectorAll(".menu-drop").forEach((d) => d.remove());
      document.querySelectorAll(".menu-item.open").forEach((d) => d.classList.remove("open"));
      wrap.classList.add("open");
      const drop = document.createElement("div");
      drop.className = "menu-drop";
      for (const it of items) {
        const b = document.createElement("button");
        b.textContent = it.label;
        b.addEventListener("click", () => {
          drop.remove();
          wrap.classList.remove("open");
          it.action();
        });
        drop.appendChild(b);
      }
      wrap.appendChild(drop);
    });
    bar.appendChild(wrap);
  }
  document.addEventListener("click", () => {
    document.querySelectorAll(".menu-drop").forEach((d) => d.remove());
    document.querySelectorAll(".menu-item.open").forEach((d) => d.classList.remove("open"));
  });
}

function buildToolbar(winEl: HTMLElement) {
  const tb = winEl.querySelector("#toolbar")!;
  const defs = [
    { icon: "icons/new.ico", label: "New", action: () => setEditorText("") },
    { icon: "icons/open.ico", label: "Load sample", action: () => setEditorText("Welcome to Win98 Speech Studio. This is a sample text. Try changing the voice, rate, pitch, and volume!") },
    { icon: "icons/save.ico", label: "Download", action: () => downloadLast() },
    { icon: "icons/play.ico", label: "Speak", action: () => speak() },
    { icon: "icons/stop.ico", label: "Stop", action: () => stopSpeak() },
    { icon: "icons/search.ico", label: "Find voice", action: () => (document.getElementById("f-query") as HTMLInputElement)?.focus() },
    { icon: "icons/star.ico", label: "Favorite", action: () => toggleFavorite(state.selectedVoice) },
    { icon: "icons/settings.ico", label: "Format", action: () => openAudioFormat() },
    { icon: "icons/info.ico", label: "About", action: () => openAbout() },
  ];
  for (const d of defs) {
    const b = document.createElement("button");
    b.className = "tool-btn";
    b.title = d.label;
    b.innerHTML = `<img data-win98-asset="${d.icon}" src="${assetUrl(d.icon)}" onerror="this.onerror=null;this.src='${SVG_FALLBACK("T")}'" alt="">${d.label}`;
    b.addEventListener("click", d.action);
    tb.appendChild(b);
  }
  const modeBtn = document.createElement("button");
  modeBtn.className = "tool-btn";
  modeBtn.textContent = `Mode: ${state.mode === "classic" ? "Classic" : "Multi-Window"}`;
  modeBtn.title = "Toggle Classic / Multi-Window mode";
  modeBtn.addEventListener("click", () => {
    state.mode = state.mode === "classic" ? "multi" : "classic";
    savePrefs();
    modeBtn.textContent = `Mode: ${state.mode === "classic" ? "Classic" : "Multi-Window"}`;
    const w = getWindow("main");
    if (w) {
      if (state.mode === "classic") {
        w.el.classList.add("maximized");
        w.el.style.left = "0px"; w.el.style.top = "0px";
      } else {
        w.el.classList.remove("maximized");
        w.el.style.width = "860px"; w.el.style.height = "560px";
        w.el.style.left = "40px"; w.el.style.top = "20px";
      }
    }
    flash(`Mode: ${state.mode === "classic" ? "Classic (maximized)" : "Multi-Window (draggable)"}`);
  });
  tb.appendChild(modeBtn);

  const themeLabel = document.createElement("label");
  themeLabel.className = "theme-picker";
  themeLabel.title = "Persisted UI theme (speech_studio_theme)";
  themeLabel.append("Theme ");
  const themeSelect = document.createElement("select");
  themeSelect.id = "theme-select";
  themeSelect.setAttribute("aria-label", "UI theme");
  for (const theme of THEMES) {
    const option = document.createElement("option");
    option.value = theme;
    option.textContent = theme === "win98" ? "Win98" : theme === "xp" ? "XP Luna" : theme === "7" ? "Windows 7 Aero" : "Windows 10 Fluent";
    themeSelect.appendChild(option);
  }
  themeSelect.value = currentTheme();
  themeSelect.addEventListener("change", () => changeTheme(themeSelect.value as Theme));
  themeLabel.appendChild(themeSelect);
  tb.appendChild(themeLabel);
}

/* ================= voices ================= */
function syncVoiceOptions(): void {
  const localeSel = document.getElementById("f-locale") as HTMLSelectElement | null;
  if (!localeSel) return;
  const supportedVoices = state.voices.filter((voice) => voice.supported !== false);
  const locales = listLocales(supportedVoices);
  const current = state.filters.locale;
  localeSel.innerHTML = `<option value="">All languages</option>` + locales.map((locale) => `<option value="${escapeHtml(locale)}">${escapeHtml(locale)}</option>`).join("");
  // Keep a saved language visible even while a catalog request is in flight.
  if (current && !locales.includes(current)) {
    const option = document.createElement("option");
    option.value = current;
    option.textContent = current;
    localeSel.appendChild(option);
  }
  localeSel.value = current;
}

async function loadVoices(force = false, notify = true): Promise<void> {
  // A single in-flight request is shared by boot, reopen, and diagnostics.
  if (state.voiceRequest) return state.voiceRequest;
  if (!force && state.voices.length > 0) {
    syncVoiceOptions();
    renderHistory();
    renderVoices();
    setStatus(`Cached voices: ${state.voices.length}${state.voiceSource ? ` (source: ${state.voiceSource})` : ""}`);
    return;
  }
  const request = (async () => {
    setStatus("Loading voices…");
    try {
      const res = await fetchVoices();
      state.voices = res.voices;
      state.voiceSource = res.source;
      state.voiceCachedAt = res.cachedAt ?? new Date().toISOString();
      const supportedVoices = res.voices.filter((voice) => voice.supported !== false);
      if (supportedVoices.length > 0 && !supportedVoices.some((voice) => voice.shortName === state.selectedVoice)) {
        state.selectedVoice = supportedVoices[0].shortName;
        state.history = [state.selectedVoice, ...state.history.filter((name) => name !== state.selectedVoice)].slice(0, 20);
      }
      persistState();
      if (!getWindow("main")) return;
      const selectedStatus = document.getElementById("st-voice");
      if (selectedStatus) selectedStatus.textContent = `Voice: ${state.selectedVoice}`;
      syncVoiceOptions();
      const localeSel = document.getElementById("f-locale") as HTMLSelectElement | null;
      if (localeSel) localeSel.value = state.filters.locale;
      // Edge voices do not carry legacy style lists. Keep the old controls
      // visible but disabled rather than offering styles that cannot synthesize.
      syncStyleOptions();
      renderHistory();
      renderVoices();
      setStatus(`Voices: ${res.count} (source: ${res.source})`);
    } catch (e) {
      if (!getWindow("main")) return;
      setStatus("Failed to load voices");
      if (notify) await showError(`Could not load voices: ${errText(e)}`);
    }
  })();
  state.voiceRequest = request;
  try {
    await request;
  } finally {
    if (state.voiceRequest === request) state.voiceRequest = null;
  }
}

function syncStyleOptions(): void {
  const select = document.getElementById("p-style") as HTMLSelectElement | null;
  const degree = document.getElementById("p-degree") as HTMLInputElement | null;
  if (select) {
    select.innerHTML = '<option value="general">general</option>';
    select.value = "general";
    select.disabled = true;
  }
  if (degree) degree.disabled = true;
  const filter = document.getElementById("f-style") as HTMLSelectElement | null;
  if (filter) {
    filter.innerHTML = '<option value="general">Styles unavailable</option>';
    filter.value = "general";
    filter.disabled = true;
  }
}

function currentFilter() {
  return {
    query: (document.getElementById("f-query") as HTMLInputElement | null)?.value ?? state.filters.query,
    locale: (document.getElementById("f-locale") as HTMLSelectElement | null)?.value ?? state.filters.locale,
    gender: (document.getElementById("f-gender") as HTMLSelectElement | null)?.value ?? state.filters.gender,
    voiceType: (document.getElementById("f-type") as HTMLSelectElement | null)?.value ?? state.filters.voiceType,
    style: (document.getElementById("f-style") as HTMLSelectElement | null)?.value ?? state.filters.style,
    favoritesOnly: (document.getElementById("f-fav") as HTMLInputElement | null)?.checked ?? state.filters.favoritesOnly,
    favoriteIds: state.favorites,
  };
}

function renderVoices() {
  const list = document.getElementById("voice-list")!;
  if (!list) return;
  const filtered = filterVoices(state.voices, currentFilter());
  list.innerHTML = "";
  if (filtered.length === 0) {
    list.innerHTML = `<div style="padding:8px;color:#666">No voices match the filters.</div>`;
    return;
  }
  for (const v of filtered.slice(0, 400)) {
    const row = document.createElement("div");
    row.className = `voice-row${v.shortName === state.selectedVoice ? " selected" : ""}`;
    row.setAttribute("role", "option");
    const fav = state.favorites.has(v.shortName);
    row.innerHTML = `
      <button class="fav" title="Favorite">${fav ? "★" : "☆"}</button>
      <span class="vname">${escapeHtml(v.shortName)}</span>
      <span class="vmeta">${escapeHtml(v.locale)} · ${escapeHtml(v.gender)}${isNeural(v) ? " · Neural" : ""}${isHD(v) ? " · HD" : ""}</span>`;
    row.addEventListener("click", () => selectVoice(v.shortName));
    row.querySelector(".fav")!.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFavorite(v.shortName);
    });
    list.appendChild(row);
  }
  setStatus(`Showing ${Math.min(filtered.length, 400)} of ${filtered.length} voices`);
}

function renderHistory(): void {
  const select = document.getElementById("f-history") as HTMLSelectElement | null;
  if (!select) return;
  const previous = select.value;
  select.innerHTML = `<option value="">Recent voices</option>` + state.history.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
  select.value = state.history.includes(previous) ? previous : "";
}

function selectVoice(shortName: string) {
  const selected = state.voices.find((voice) => voice.shortName === shortName);
  if (selected?.supported === false) {
    flash(`Voice is not supported by Edge: ${shortName}`);
    return;
  }
  state.selectedVoice = shortName;
  state.history = [shortName, ...state.history.filter((h) => h !== shortName)].slice(0, 20);
  savePrefs();
  renderHistory();
  const st = document.getElementById("st-voice");
  if (st) st.textContent = `Voice: ${shortName}`;
  syncStyleOptions();
  renderVoices();
}

function toggleFavorite(shortName: string) {
  if (state.favorites.has(shortName)) state.favorites.delete(shortName);
  else state.favorites.add(shortName);
  savePrefs();
  renderVoices();
  flash(state.favorites.has(shortName) ? `★ ${shortName} added to favorites` : `☆ ${shortName} removed from favorites`);
}

/* ================= editor ================= */
function editorEl(): HTMLTextAreaElement {
  return document.getElementById("editor") as HTMLTextAreaElement;
}
function setEditorText(t: string) {
  const el = document.getElementById("editor") as HTMLTextAreaElement | null;
  if (!el) {
    if (state.tab === "ssml") state.ssmlText = t;
    else state.plainText = t;
    persistState();
    return;
  }
  if (state.tab === "ssml" && t) {
    state.ssmlText = buildEdgeSsml(t, { voice: state.selectedVoice, ...paramsForVoice(state.selectedVoice) });
    el.value = state.ssmlText;
  } else {
    if (state.tab === "ssml") {
      state.ssmlText = t;
      if (!t) state.plainText = "";
    } else {
      state.plainText = t;
    }
    el.value = t;
  }
  updateCounters();
  persistState();
}

function ssmlToPlain(ssml: string): string {
  return ssml
    .replace(/<[^>]*>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function setActiveTab(next: EditorTab): void {
  state.tab = next;
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.classList.toggle("active", (tab as HTMLElement).dataset.tab === next);
  });
}

function switchTab(next: EditorTab): void {
  if (next === state.tab) return;
  const el = document.getElementById("editor") as HTMLTextAreaElement | null;
  if (el) {
    if (state.tab === "plain") state.plainText = el.value;
    else state.ssmlText = el.value;
    if (next === "ssml") {
      state.ssmlText = buildEdgeSsml(el.value, { voice: state.selectedVoice, ...paramsForVoice(state.selectedVoice) });
      el.value = state.ssmlText;
    } else {
      state.plainText = ssmlToPlain(el.value);
      el.value = state.plainText;
    }
  } else if (next === "ssml") {
    state.ssmlText = buildEdgeSsml(state.plainText, { voice: state.selectedVoice, ...paramsForVoice(state.selectedVoice) });
  } else {
    state.plainText = ssmlToPlain(state.ssmlText);
  }
  setActiveTab(next);
  updateCounters();
  persistState();
}

/** Switch to SSML before inserting markup and restore a useful selection. */
function ensureSsmlForEdit(): { start: number; end: number } {
  const el = editorEl();
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const selected = el.value.slice(start, end);
  if (state.tab !== "ssml") {
    switchTab("ssml");
    const encoded = escapeXml(selected);
    const at = encoded ? el.value.indexOf(encoded) : -1;
    const nextStart = at >= 0 ? at : el.value.length;
    const nextEnd = at >= 0 ? at + encoded.length : nextStart;
    el.focus();
    el.selectionStart = nextStart;
    el.selectionEnd = nextEnd;
    return { start: nextStart, end: nextEnd };
  }
  return { start, end };
}

function getParams() {
  return {
    rate: state.rate,
    pitch: state.pitch,
    volume: state.volume,
    format: "mp3" as const,
  };
}
function paramsForVoice(voiceName: string) {
  // Keep the voice argument for call-site symmetry; Edge needs no style fallback.
  void voiceName;
  return getParams();
}

function currentSsml(): string {
  const p = paramsForVoice(state.selectedVoice);
  const editor = document.getElementById("editor") as HTMLTextAreaElement | null;
  if (state.tab === "ssml") return editor?.value ?? state.ssmlText;
  return buildEdgeSsml(editor?.value ?? state.plainText, { voice: state.selectedVoice, ...p });
}
function updateCounters() {
  const el = document.getElementById("counters");
  const editor = document.getElementById("editor") as HTMLTextAreaElement | null;
  if (!el || !editor) return;
  const text = editor.value;
  const bytes = new TextEncoder().encode(text).length;
  const spokenText = state.tab === "ssml" ? ssmlToPlain(text) : text;
  const p = getParams();
  const est = estimateDurationSec(spokenText, p.rate);
  el.textContent = `Chars: ${text.length} · Bytes: ${bytes} · Est. duration: ${est.toFixed(1)}s · Chunks: ${chunkText(spokenText).length}`;
}

function wireControls(_winEl: HTMLElement) {
  const $ = (id: string) => document.getElementById(id)!;
  // tabs
  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => switchTab((t as HTMLElement).dataset.tab as EditorTab));
  });
  editorEl().addEventListener("input", () => {
    const editor = editorEl();
    if (state.tab === "ssml") state.ssmlText = editor.value;
    else state.plainText = editor.value;
    updateCounters();
    persistState();
  });

  // filters
  const onFilter = () => {
    captureUiState();
    persistState();
    renderVoices();
  };
  for (const id of ["f-query", "f-locale", "f-gender", "f-type", "f-style", "f-fav"]) {
    $(id).addEventListener("input", onFilter);
    $(id).addEventListener("change", onFilter);
  }
  $("f-history").addEventListener("change", (event) => {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value) selectVoice(value);
  });
  $("btn-reload").addEventListener("click", () => { void loadVoices(true); });
  $("btn-preview").addEventListener("click", () => speak(true));
  $("btn-compare").addEventListener("click", compareVoices);
  $("btn-speak").addEventListener("click", () => speak());
  $("btn-stop").addEventListener("click", stopSpeak);
  $("btn-download").addEventListener("click", downloadLast);
  $("btn-batch").addEventListener("click", doBatchExport);

  // Param outputs are backed by state, not by the lifetime of the DOM.
  const bind = (id: string, out: string, fmt: (v: number) => string, key?: "rate" | "pitch" | "volume") => {
    const el = $(id) as HTMLInputElement;
    const o = $(out) as HTMLOutputElement;
    if (key) el.value = String(state[key]);
    const upd = (save: boolean) => {
      const value = Number(el.value);
      if (key) state[key] = value;
      o.value = fmt(value);
      updateCounters();
      if (save) persistState();
    };
    el.addEventListener("input", () => upd(true));
    upd(false);
  };
  bind("p-rate", "o-rate", (v) => `${v > 0 ? "+" : ""}${v}%`, "rate");
  bind("p-pitch", "o-pitch", (v) => `${v > 0 ? "+" : ""}${v}st`, "pitch");
  bind("p-volume", "o-volume", (v) => `${v}%`, "volume");
  bind("p-degree", "o-degree", (v) => `${v}`);
  $("p-format").addEventListener("change", () => { state.format = getParams().format; persistState(); });

  // tag insertion bar
  const tagbar = $("tagbar");
  const tags: { label: string; run: () => void }[] = [
    { label: "<break 500ms>", run: () => insertAtCursor(breakTag(500)) },
    { label: "<break 1000ms>", run: () => insertAtCursor(breakTag(1000)) },
    { label: "Emphasis", run: () => wrapSelection((s) => emphasisTag(s, "strong")) },
    { label: "Slow fragment", run: () => wrapSelection((s) => wrapProsody(s, "rate", "-20%")) },
    { label: "Fast fragment", run: () => wrapSelection((s) => wrapProsody(s, "rate", "+20%")) },
    { label: "High pitch", run: () => wrapSelection((s) => wrapProsody(s, "pitch", "+3st")) },
    { label: "Low pitch", run: () => wrapSelection((s) => wrapProsody(s, "pitch", "-3st")) },
    { label: "Loud", run: () => wrapSelection((s) => wrapProsody(s, "volume", "100")) },
    { label: "Quiet", run: () => wrapSelection((s) => wrapProsody(s, "volume", "50")) },
  ];
  for (const t of tags) {
    const b = document.createElement("button");
    b.className = "btn98";
    b.textContent = t.label;
    b.addEventListener("click", t.run);
    tagbar.appendChild(b);
  }

  // phrase presets
  const presets = $("presets");
  const phrases = [
    "Welcome to Win98 Speech Studio!",
    "The quick brown fox jumps over the lazy dog.",
    "Hello! How are you today?",
    "This is a test of the emergency broadcast system.",
    "Numbers: 1, 2, 3, 42, 100, 2026.",
  ];
  const lbl = document.createElement("span");
  lbl.textContent = "Presets:";
  presets.appendChild(lbl);
  for (const ph of phrases) {
    const b = document.createElement("button");
    b.className = "btn98";
    b.textContent = ph.length > 28 ? ph.slice(0, 28) + "…" : ph;
    b.title = ph;
    b.addEventListener("click", () => setEditorText(ph));
    presets.appendChild(b);
  }
}

function insertAtCursor(snippet: string) {
  const { start: s, end: e } = ensureSsmlForEdit();
  const el = editorEl();
  el.value = el.value.slice(0, s) + snippet + el.value.slice(e);
  el.focus();
  el.selectionStart = el.selectionEnd = s + snippet.length;
  if (state.tab === "ssml") state.ssmlText = el.value;
  else state.plainText = el.value;
  updateCounters();
  persistState();
}
function wrapSelection(fn: (s: string) => string) {
  const { start: s, end: e } = ensureSsmlForEdit();
  const el = editorEl();
  const sel = ssmlToPlain(el.value.slice(s, e)) || "selected text";
  const wrapped = fn(sel);
  el.value = el.value.slice(0, s) + wrapped + el.value.slice(e);
  el.focus();
  if (state.tab === "ssml") state.ssmlText = el.value;
  else state.plainText = el.value;
  updateCounters();
  persistState();
}

function setStatus(msg: string) {
  const el = document.getElementById("st-msg");
  if (el) el.textContent = msg;
}

/* ================= playback ================= */
function attachLastAudio(): void {
  const audio = document.getElementById("player") as HTMLAudioElement | null;
  if (!audio) return;
  if (state.lastUrl) URL.revokeObjectURL(state.lastUrl);
  state.lastUrl = null;
  if (state.lastBlob) {
    state.lastUrl = URL.createObjectURL(state.lastBlob);
    audio.src = state.lastUrl;
  } else {
    audio.removeAttribute("src");
  }
}

function handleMainWindowClose(): void {
  captureUiState();
  persistState();
  const active = state.abort;
  state.abort = null;
  active?.abort();
  const audio = document.getElementById("player") as HTMLAudioElement | null;
  audio?.pause();
  if (state.lastUrl) URL.revokeObjectURL(state.lastUrl);
  state.lastUrl = null;
  setBusy(false);
}

function operationWasCancelled(ac: AbortController): boolean {
  return ac.signal.aborted && state.abort !== ac;
}

function setBusy(busy: boolean) {
  const speakButton = document.getElementById("btn-speak") as HTMLButtonElement | null;
  const stopButton = document.getElementById("btn-stop") as HTMLButtonElement | null;
  const progress = document.getElementById("progress") as HTMLProgressElement | null;
  if (speakButton) speakButton.disabled = busy;
  if (stopButton) stopButton.disabled = !busy;
  if (progress) progress.hidden = !busy;
}

function stopSpeak() {
  state.abort?.abort();
  state.abort = null;
  const audio = document.getElementById("player") as HTMLAudioElement | null;
  audio?.pause();
  setBusy(false);
  setStatus("Stopped");
}

function playBlob(audio: HTMLAudioElement, blob: Blob, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      audio.onended = null;
      audio.onerror = null;
      audio.removeEventListener("pause", finish);
      signal?.removeEventListener("abort", onAbort);
      URL.revokeObjectURL(url);
      resolve();
    };
    const onAbort = () => {
      audio.pause();
      finish();
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    audio.onended = finish;
    audio.onerror = finish;
    signal?.addEventListener("abort", onAbort, { once: true });
    audio.src = url;
    void Promise.resolve()
      .then(() => audio.play())
      .then(() => {
        if (finished) return;
        if (audio.ended || audio.paused) finish();
        else audio.addEventListener("pause", finish, { once: true });
      })
      .catch(finish);
  });
}

async function speak(preview = false) {
  if (state.abort) {
    setStatus("Already busy");
    return;
  }
  const editor = document.getElementById("editor") as HTMLTextAreaElement | null;
  if (!editor) {
    setStatus("Open Speech Studio before speaking");
    return;
  }
  const hasEditorText = Boolean(editor.value.trim());
  const rawText = hasEditorText ? editor.value.trim() : preview ? `This is a preview of ${state.selectedVoice}.` : "";
  const useSsml = state.tab === "ssml" && hasEditorText;
  const spokenText = useSsml ? ssmlToPlain(rawText) : rawText;
  if (!spokenText) {
    await showWarning("Editor is empty. Type some text first.");
    return;
  }
  if (useSsml) {
    const err = validateSsml(rawText);
    if (err) {
      await showError(`Invalid SSML: ${err}`);
      return;
    }
  }
  const p = paramsForVoice(state.selectedVoice);
  const chunks = useSsml ? [rawText] : chunkText(spokenText, 800);
  const ac = new AbortController();
  state.abort = ac;
  setBusy(true);
  const progress = document.getElementById("progress") as HTMLProgressElement;
  const audio = document.getElementById("player") as HTMLAudioElement;
  const blobs: Blob[] = [];
  try {
    for (let i = 0; i < chunks.length; i++) {
      if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
      progress.value = Math.round((i / chunks.length) * 100);
      setStatus(`Synthesizing chunk ${i + 1}/${chunks.length}…`);
      const ssml = useSsml ? chunks[i] : buildEdgeSsml(chunks[i], { voice: state.selectedVoice, ...p });
      const cacheKey = `${state.selectedVoice}|${ssml}|${p.format}`;
      let blob = await idbGet(cacheKey);
      if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (!blob) {
        blob = await synthesize({ ssml, voice: state.selectedVoice, format: p.format }, ac.signal);
        if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
        await idbSet(cacheKey, blob);
      }
      blobs.push(blob);
      // play chunk-by-chunk for long texts
      if (chunks.length > 1 || preview) {
        await playBlob(audio, blob, ac.signal);
        if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
      }
    }
    progress.value = 100;
    const merged = await mergeEdgeAudioBlobs(blobs);
    if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
    state.lastBlob = merged;
    state.lastFilename = `speech-${state.selectedVoice}.mp3`;
    if (chunks.length === 1 && !preview) {
      await playBlob(audio, merged, ac.signal);
      if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
    }
    (document.getElementById("btn-download") as HTMLButtonElement).disabled = false;
    const cacheEl = document.getElementById("st-cache");
    if (cacheEl) cacheEl.textContent = `Cache: ${blobs.length} chunk(s)`;
    setStatus(`Done — ${merged.size} bytes`);
  } catch (e) {
    if (operationWasCancelled(ac) || !getWindow("main")) return;
    if ((e as Error).name === "AbortError") {
      setStatus("Cancelled");
    } else {
      setStatus("Synthesis failed");
      await showError(`Synthesis failed: ${errText(e)}`);
    }
  } finally {
    if (state.abort === ac) {
      state.abort = null;
      setBusy(false);
    }
  }
}

async function compareVoices() {
  if (state.abort) {
    setStatus("Already busy");
    return;
  }
  if (!getWindow("main")) return;
  // A/B: speak the same short sample with current voice, then with the next voice in the list
  const sample = "This is an A B comparison sample. How do I sound?";
  const supportedVoices = state.voices.filter((voice) => voice.supported !== false);
  const idx = supportedVoices.findIndex((v) => v.shortName === state.selectedVoice);
  const other = supportedVoices[(idx + 1) % Math.max(1, supportedVoices.length)];
  if (!other || supportedVoices.length < 2) {
    await showWarning("Load at least two voices to compare them.");
    return;
  }
  const p = getParams();
  const ac = new AbortController();
  state.abort = ac;
  setBusy(true);
  const audio = document.getElementById("player") as HTMLAudioElement;
  try {
    for (const [label, voice] of [["A", state.selectedVoice], ["B", other.shortName]] as const) {
      if (ac.signal.aborted) break;
      setStatus(`Compare ${label}: ${voice}`);
      const ssml = buildEdgeSsml(sample, { voice, ...paramsForVoice(voice) });
      const blob = await synthesize({ ssml, voice, format: p.format }, ac.signal);
      if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
      await playBlob(audio, blob, ac.signal);
      if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
    }
    if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
    setStatus(`Compare done: A=${state.selectedVoice} vs B=${other.shortName}`);
  } catch (e) {
    if (operationWasCancelled(ac)) return;
    if (getWindow("main") && (e as Error).name !== "AbortError") await showError(`Compare failed: ${errText(e)}`);
  } finally {
    if (state.abort === ac) {
      state.abort = null;
      setBusy(false);
    }
  }
}

function downloadLast() {
  if (!state.lastBlob) {
    showWarning("Nothing to download yet. Synthesize something first.");
    return;
  }
  downloadBlob(state.lastBlob, state.lastFilename);
}

async function doBatchExport() {
  if (state.abort) {
    setStatus("Already busy");
    return;
  }
  const editor = document.getElementById("editor") as HTMLTextAreaElement | null;
  if (!editor) return;
  const rawText = editor.value.trim();
  const spokenText = state.tab === "ssml" ? ssmlToPlain(rawText) : rawText;
  if (!spokenText) {
    await showWarning("Editor is empty.");
    return;
  }
  if (state.tab === "ssml") {
    const err = validateSsml(rawText);
    if (err) {
      await showError(`Invalid SSML: ${err}`);
      return;
    }
  }
  const p = paramsForVoice(state.selectedVoice);
  const chunks = state.tab === "ssml" ? [rawText] : chunkText(spokenText, 800);
  const ac = new AbortController();
  state.abort = ac;
  setBusy(true);
  setStatus(`Batch export: ${chunks.length} chunk(s)…`);
  try {
    const blob = await batchExport({ chunks, voice: state.selectedVoice, ...p }, ac.signal);
    if (ac.signal.aborted) throw new DOMException("Aborted", "AbortError");
    downloadBlob(blob, `speech-batch-${state.selectedVoice}.mp3`);
    setStatus(`Batch export done — ${blob.size} bytes`);
  } catch (e) {
    if (operationWasCancelled(ac)) return;
    if (getWindow("main") && (e as Error).name !== "AbortError") await showError(`Batch export failed: ${errText(e)}`);
  } finally {
    if (state.abort === ac) {
      state.abort = null;
      setBusy(false);
    }
  }
}

async function copySsml() {
  try {
    await navigator.clipboard.writeText(currentSsml());
    flash("SSML copied to clipboard");
  } catch {
    await showWarning("Clipboard is unavailable in this browser context.");
  }
}

function validateCurrentSsml(announce: boolean) {
  const err = validateSsml(currentSsml());
  if (err) {
    if (announce) showError(`Invalid SSML: ${err}`);
    return false;
  }
  if (announce) showInfo("SSML is structurally valid.");
  return true;
}

/* ================= dialogs ================= */
function openThemeSettings(): void {
  const dialog = showDialog({
    title: "Theme / Settings",
    icon: "icons/settings.ico",
    bodyHtml: `
      <label for="theme-dialog-select">Interface theme</label>
      <select id="theme-dialog-select">
        <option value="win98">Windows 98 — classic 3D</option>
        <option value="xp">Windows XP — Luna blue</option>
        <option value="7">Windows 7 — Aero glass</option>
        <option value="10">Windows 10 — Fluent</option>
      </select>
      <p>The choice is saved in <code>localStorage</code> as <code>speech_studio_theme</code>. Each theme loads its own local icons, cursors, controls, sounds, and <code>asset-manifest.json</code>; missing era-specific artwork uses the documented SVG/CSS fallbacks.</p>`,
    buttons: [],
  });
  const select = dialog.el.querySelector("#theme-dialog-select") as HTMLSelectElement;
  select.value = currentTheme();
  const actions = document.createElement("div");
  actions.className = "dlg-actions";
  const apply = document.createElement("button");
  apply.className = "btn98 primary";
  apply.textContent = "Apply";
  apply.addEventListener("click", () => {
    changeTheme(select.value as Theme);
    dialog.close();
  });
  const close = document.createElement("button");
  close.className = "btn98";
  close.textContent = "Cancel";
  close.addEventListener("click", dialog.close);
  actions.append(apply, close);
  dialog.el.querySelector(".win-body")?.appendChild(actions);
}

function openAudioFormat() {
  const p = getParams();
  showDialog({
    title: "Audio Format",
    icon: "icons/settings.ico",
    bodyHtml: `
      <dl class="kv">
        <dt>Format</dt><dd>MP3 (audio-24khz-48kbitrate-mono-mp3)</dd>
        <dt>Sample rate</dt><dd>24 kHz</dd>
        <dt>Channels</dt><dd>Mono</dd>
        <dt>Voice</dt><dd>${escapeHtml(state.selectedVoice)}</dd>
        <dt>Rate / Pitch / Volume</dt><dd>${p.rate}% / ${p.pitch}st / ${p.volume}%</dd>
        <dt>Speaking styles</dt><dd>Not used by Edge; legacy style options are disabled</dd>
      </dl>
      <p style="margin:4px 0">Edge synthesis returns MP3. Press <b>Speak</b> to generate audio with the current voice and prosody.</p>`,
  });
}

function openSsmlInspector() {
  const ssml = currentSsml();
  const { close, el } = showDialog({
    title: "SSML Inspector",
    icon: "icons/text.ico",
    bodyHtml: `<pre id="ssml-view"></pre><div class="dlg-actions"></div>`,
    buttons: [],
  });
  (el.querySelector("#ssml-view") as HTMLElement).textContent = ssml;
  const actions = el.querySelector(".dlg-actions") as HTMLElement;
  const copyBtn = document.createElement("button");
  copyBtn.className = "btn98";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(ssml); flash("Copied"); } catch { /* ignore */ }
  });
  const okBtn = document.createElement("button");
  okBtn.className = "btn98 primary";
  okBtn.textContent = "OK";
  okBtn.addEventListener("click", close);
  actions.append(copyBtn, okBtn);
}

async function openDiagnostics() {
  let healthText = "…";
  let voicesText = "…";
  try {
    const h = await fetchHealth();
    healthText = `ok=${h.ok} edgeReady=${h.edgeReady} cacheWritable=${h.cacheWritable}`;
  } catch (e) {
    healthText = `health check failed: ${errText(e)}`;
  }
  try {
    if (state.voices.length === 0) await loadVoices(false, false);
    voicesText = state.voices.length > 0
      ? `${state.voices.length} voices (source: ${state.voiceSource || "cache"})`
      : "voices unavailable";
  } catch (e) {
    voicesText = `voices failed: ${errText(e)}`;
  }
  showDialog({
    title: "Connection / Diagnostics",
    icon: "icons/computer.ico",
    bodyHtml: `
      <dl class="kv">
        <dt>Server</dt><dd>GET api/tts.php?action=health</dd>
        <dt>Health</dt><dd>${escapeHtml(healthText)}</dd>
        <dt>Voices</dt><dd>${escapeHtml(voicesText)}</dd>
        <dt>Selected voice</dt><dd>${escapeHtml(state.selectedVoice)}</dd>
        <dt>Favorites</dt><dd>${state.favorites.size} saved</dd>
        <dt>History</dt><dd>${state.history.length} entries</dd>
      </dl>
      <p style="margin:4px 0">Edge Read Aloud needs no API key or account. If synthesis is unavailable, check outbound HTTPS and writable <code>cache/</code> permissions. Cached voices remain available with the <code>STALE</code> source.</p>`,
  });
}

function openAbout() {
  showDialog({
    title: "About Win98 Speech Studio",
    icon: "icons/info.ico",
    bodyHtml: `
      <p><b>Win98 Speech Studio</b> — all-in-one Text-to-Speech studio in Windows 98 style.</p>
      <p><b>Edge Neural TTS</b> — powered by Microsoft Edge Read Aloud through this app's own <code>api/tts.php</code> endpoint. No API key, account, or Node.js runtime is required. Text is sent to Microsoft's Edge service, whose unofficial protocol may change.</p>
      <p>UI assets: <code>bartekl1/windows-ui-assets</code> supplies XP–11 icons, cursors, and sounds. Win98 uses the closest available XP set; all four themes have local manifests under <code>win98-assets/</code>, with documented SVG/CSS fallbacks for missing frames, gradients, and states.</p>`,
  });
}

/* ================= boot ================= */
function hydrateStaticAssets(): void {
  document.querySelectorAll<HTMLImageElement>("img[data-win98-asset]").forEach((img) => {
    img.src = assetUrl(img.dataset.win98Asset ?? "");
    img.onerror = () => {
      img.onerror = null;
      img.src = SVG_FALLBACK("S");
    };
  });
}

document.addEventListener("speech-studio-theme-change", refreshThemeAssets);
applyTheme(readTheme(browserStorage()));
hydrateStaticAssets();
buildDesktop();
buildMainWindow();
refreshHealth();
setInterval(refreshHealth, 60_000);
void loadVoices();
