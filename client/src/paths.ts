/**
 * Resolve URLs from the directory that contains index.html. In the production
 * bundle the module lives in /assets/, so its URL also identifies the install
 * root when Apache's SPA fallback serves index.html for another route.
 */
function appDirectory(): URL {
  const moduleUrl = new URL(import.meta.url);
  const assetMarker = "/assets/";
  const assetAt = moduleUrl.pathname.lastIndexOf(assetMarker);
  if (assetAt >= 0) {
    moduleUrl.pathname = moduleUrl.pathname.slice(0, assetAt + 1);
    moduleUrl.search = "";
    moduleUrl.hash = "";
    return moduleUrl;
  }

  // Vite development serves modules from /src/, not /assets/. Follow the
  // same directory rules as a browser resolving ./assets and ./api URLs.
  const url = new URL(window.location.href);
  if (!url.pathname.endsWith("/")) {
    url.pathname = url.pathname.slice(0, url.pathname.lastIndexOf("/") + 1);
  }
  url.search = "";
  url.hash = "";
  return url;
}

export function appUrl(relativePath: string): string {
  return new URL(relativePath.replace(/^\/+/, ""), appDirectory()).toString();
}

export function apiUrl(action: string): string {
  const url = new URL(appUrl("api/tts.php"));
  url.searchParams.set("action", action);
  return url.toString();
}
