/** Minimal window manager: drag, focus, minimize, maximize, taskbar. */
import { appUrl } from "./paths.js";
import { currentTheme } from "./theme.js";

export interface WinHandle {
  el: HTMLElement;
  title: string;
  icon: string;
  restoreRect: { left: number; top: number; width: number; height: number } | null;
  onClose?: () => void;
}

const windows = new Map<string, WinHandle>();
let zTop = 10;
let activeId: string | null = null;

export function assetUrl(logical: string): string {
  // Each theme has its own local manifest and asset directory. The image
  // onerror handlers provide an SVG fallback if a download was unavailable.
  return appUrl(`win98-assets/${currentTheme()}/${logical.replace(/^\/+/, "")}`);
}

export function iconOrFallback(logical: string, fallbackSvg: string): HTMLImageElement {
  const img = document.createElement("img");
  img.src = assetUrl(logical);
  img.alt = "";
  img.onerror = () => {
    img.onerror = null;
    img.src = fallbackSvg;
  };
  return img;
}

const FALLBACK_FACES = { win98: "#c0c0c0", xp: "#ece9d8", "7": "#dceeff", "10": "#f3f3f3" } as const;

export const SVG_FALLBACK = (label: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="${FALLBACK_FACES[currentTheme()]}"/><text x="8" y="12" font-size="9" text-anchor="middle" font-family="monospace">${label}</text></svg>`,
  )}`;

export function createWindow(opts: {
  id: string;
  title: string;
  icon?: string;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
  parent?: HTMLElement;
  maximized?: boolean;
  onClose?: () => void;
}): WinHandle {
  const desktop = opts.parent ?? document.getElementById("desktop")!;
  const el = document.createElement("section");
  el.className = "win";
  el.dataset.winId = opts.id;
  el.style.width = `${opts.width ?? 860}px`;
  el.style.height = `${opts.height ?? 560}px`;
  el.style.left = `${opts.left ?? 40}px`;
  el.style.top = `${opts.top ?? 20}px`;
  if (opts.maximized) el.classList.add("maximized");

  const icon = opts.icon ?? "icons/speaker.ico";
  el.innerHTML = `
    <div class="win-titlebar">
      <img src="${assetUrl(icon)}" onerror="this.onerror=null;this.src='${SVG_FALLBACK("S")}'" alt="">
      <span class="title">${opts.title}</span>
      <button class="win-btn" data-act="min" title="Minimize">_</button>
      <button class="win-btn" data-act="max" title="Maximize">□</button>
      <button class="win-btn" data-act="close" title="Close">×</button>
    </div>
    <div class="win-body"></div>
    <div class="win-statusbar"></div>`;
  desktop.appendChild(el);

  const handle: WinHandle = { el, title: opts.title, icon, restoreRect: null, onClose: opts.onClose };
  windows.set(opts.id, handle);
  buildTaskButton(opts.id, handle);

  el.addEventListener("pointerdown", () => focusWindow(opts.id));
  el.querySelectorAll(".win-btn").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const act = (b as HTMLElement).dataset.act;
      if (act === "min") minimizeWindow(opts.id);
      if (act === "max") toggleMaximize(opts.id);
      if (act === "close") closeWindow(opts.id);
    });
  });

  // drag by titlebar
  const bar = el.querySelector(".win-titlebar") as HTMLElement;
  bar.addEventListener("dblclick", () => toggleMaximize(opts.id));
  bar.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest(".win-btn")) return;
    if (el.classList.contains("maximized")) return;
    const startX = e.clientX - el.offsetLeft;
    const startY = e.clientY - el.offsetTop;
    const move = (ev: PointerEvent) => {
      el.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, ev.clientX - startX))}px`;
      el.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, ev.clientY - startY))}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });

  focusWindow(opts.id);
  return handle;
}

function buildTaskButton(id: string, handle: WinHandle): void {
  const bar = document.getElementById("task-buttons")!;
  const btn = document.createElement("button");
  btn.className = "task-btn";
  btn.dataset.winId = id;
  btn.innerHTML = `<img src="${assetUrl(handle.icon)}" onerror="this.onerror=null;this.src='${SVG_FALLBACK("W")}'" alt=""> ${handle.title}`;
  btn.addEventListener("click", () => {
    if (handle.el.classList.contains("minimized")) restoreWindow(id);
    else if (activeId === id) minimizeWindow(id);
    else focusWindow(id);
  });
  bar.appendChild(btn);
}

export function focusWindow(id: string): void {
  const h = windows.get(id);
  if (!h) return;
  h.el.classList.remove("minimized");
  h.el.classList.add("active");
  h.el.style.zIndex = String(++zTop);
  activeId = id;
  for (const [wid, wh] of windows) {
    if (wid !== id) wh.el.classList.remove("active");
    const tb = document.querySelector(`.task-btn[data-win-id="${wid}"]`);
    tb?.classList.toggle("active", wid === id && !wh.el.classList.contains("minimized"));
  }
}

export function minimizeWindow(id: string): void {
  const h = windows.get(id);
  if (!h) return;
  h.el.classList.add("minimized");
  h.el.classList.remove("active");
  document.querySelector(`.task-btn[data-win-id="${id}"]`)?.classList.remove("active");
  if (activeId === id) activeId = null;
}

export function restoreWindow(id: string): void {
  focusWindow(id);
}

export function toggleMaximize(id: string): void {
  const h = windows.get(id);
  if (!h) return;
  if (h.el.classList.contains("maximized")) {
    h.el.classList.remove("maximized");
    if (h.restoreRect) {
      h.el.style.left = `${h.restoreRect.left}px`;
      h.el.style.top = `${h.restoreRect.top}px`;
      h.el.style.width = `${h.restoreRect.width}px`;
      h.el.style.height = `${h.restoreRect.height}px`;
    }
  } else {
    h.restoreRect = {
      left: h.el.offsetLeft,
      top: h.el.offsetTop,
      width: h.el.offsetWidth,
      height: h.el.offsetHeight,
    };
    h.el.classList.add("maximized");
  }
  focusWindow(id);
}

export function closeWindow(id: string): void {
  const h = windows.get(id);
  if (!h) return;
  try {
    // Give the owning feature a chance to persist and abort before its DOM is
    // destroyed. A close must still complete if a feature callback fails.
    h.onClose?.();
  } finally {
    h.el.remove();
    document.querySelector(`.task-btn[data-win-id="${id}"]`)?.remove();
    windows.delete(id);
    if (activeId === id) activeId = null;
  }
}

export function getWindow(id: string): WinHandle | undefined {
  return windows.get(id);
}
