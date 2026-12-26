import { SVG_FALLBACK } from "./windows.js";

export type DialogKind = "error" | "warning" | "info";

const ICONS: Record<DialogKind, string> = {
  error: "icons/error.ico",
  warning: "icons/warning.ico",
  info: "icons/info.ico",
};

const TITLES: Record<DialogKind, string> = {
  error: "Error",
  warning: "Warning",
  info: "Information",
};

/** Escape untrusted API/error text before placing it in dialog markup. */
export function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Classic Win98 message box. Returns a promise resolved on OK/close. */
export function showMessage(kind: DialogKind, message: string, title?: string): Promise<void> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "dlg-backdrop";
    const titleText = title ?? TITLES[kind];
    backdrop.innerHTML = `
      <section class="win dlg" role="alertdialog" aria-label="${escapeHtml(titleText)}">
        <div class="win-titlebar">
          <img src="/win98-assets/${ICONS[kind]}" onerror="this.onerror=null;this.src='${SVG_FALLBACK("!")}'" alt="">
          <span class="title">${escapeHtml(titleText)}</span>
          <button class="win-btn" data-close>×</button>
        </div>
        <div class="win-body">
          <div class="dlg-msg">
            <img src="/win98-assets/${ICONS[kind]}" onerror="this.onerror=null;this.src='${SVG_FALLBACK("!")}'" alt="">
            <div style="white-space:pre-wrap">${escapeHtml(message)}</div>
          </div>
          <div class="dlg-actions"><button class="btn98 primary" data-close>OK</button></div>
        </div>
      </section>`;
    document.body.appendChild(backdrop);
    const close = () => {
      backdrop.remove();
      resolve();
    };
    backdrop.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });
    (backdrop.querySelector(".btn98") as HTMLButtonElement)?.focus();
  });
}

export function showError(message: string, title = "Error"): Promise<void> {
  return showMessage("error", message, title);
}
export function showWarning(message: string, title = "Warning"): Promise<void> {
  return showMessage("warning", message, title);
}
export function showInfo(message: string, title = "Information"): Promise<void> {
  return showMessage("info", message, title);
}

/** Generic dialog with custom HTML body + action buttons. */
export function showDialog(opts: {
  title: string;
  icon?: string;
  bodyHtml: string;
  buttons?: { label: string; primary?: boolean; onClick?: () => void }[];
}): { close: () => void; el: HTMLElement } {
  const backdrop = document.createElement("div");
  backdrop.className = "dlg-backdrop";
  backdrop.innerHTML = `
    <section class="win dlg" role="dialog" aria-label="${escapeHtml(opts.title)}">
      <div class="win-titlebar">
        <img src="/win98-assets/${escapeHtml(opts.icon ?? "icons/info.ico")}" onerror="this.onerror=null;this.src='${SVG_FALLBACK("D")}'" alt="">
        <span class="title">${escapeHtml(opts.title)}</span>
        <button class="win-btn" data-close>×</button>
      </div>
      <div class="win-body">${opts.bodyHtml}</div>
    </section>`;
  document.body.appendChild(backdrop);
  const close = () => backdrop.remove();
  backdrop.querySelector("[data-close]")?.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  const body = backdrop.querySelector(".win-body") as HTMLElement;
  for (const b of opts.buttons ?? [{ label: "OK", primary: true }]) {
    const btn = document.createElement("button");
    btn.className = `btn98${b.primary ? " primary" : ""}`;
    btn.textContent = b.label;
    btn.addEventListener("click", () => {
      b.onClick?.();
      close();
    });
    const actions = document.createElement("div");
    actions.className = "dlg-actions";
    actions.appendChild(btn);
    body.appendChild(actions);
  }
  return { close, el: backdrop };
}
