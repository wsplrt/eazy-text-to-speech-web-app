import type { SynthesizeRequest, VoicesResponse } from "../../shared/types.js";
import { apiUrl } from "./paths.js";

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function parseError(res: Response): Promise<ApiError> {
  let message = `Request failed (${res.status})`;
  let code = "HTTP";
  try {
    const body = (await res.json()) as { error?: string; code?: string };
    if (body.error) message = body.error;
    if (body.code) code = body.code;
  } catch {
    /* keep default */
  }
  return new ApiError(res.status, code, message);
}

export interface HealthResponse {
  ok: boolean;
  edgeReady: boolean;
  cacheWritable: boolean;
  provider: string;
  requiresKey: false;
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const res = await fetch(apiUrl("health"), { signal });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as HealthResponse;
}

export async function fetchVoices(signal?: AbortSignal): Promise<VoicesResponse> {
  const res = await fetch(apiUrl("voices"), { signal });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as VoicesResponse;
}

export async function synthesize(req: SynthesizeRequest, signal?: AbortSignal): Promise<Blob> {
  const res = await fetch(apiUrl("synthesize"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok) throw await parseError(res);
  return await res.blob();
}

export async function batchExport(
  payload: { chunks: string[]; voice: string; format?: "mp3"; rate?: number; pitch?: number; volume?: number },
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await fetch(apiUrl("batch-export"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) throw await parseError(res);
  return await res.blob();
}

/* ---------- IndexedDB audio cache (client-side) ---------- */
const DB_NAME = "win98-speech-studio";
const STORE = "audio";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function idbGet(key: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function idbSet(key: string, blob: Blob): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* cache is best-effort */
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
