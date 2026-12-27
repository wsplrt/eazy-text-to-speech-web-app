import type { AudioFormat } from "../../shared/types.js";

interface WavPart {
  header: Uint8Array;
  pcm: Uint8Array;
  fmt: Uint8Array | null;
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

function u32(bytes: Uint8Array, at: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0, true);
}

function putU32(bytes: Uint8Array, at: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset + at, 4).setUint32(0, value, true);
}

function parseWav(bytes: Uint8Array): WavPart | null {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 12) !== "WAVE") return null;
  let offset = 12;
  let fmt: Uint8Array | null = null;
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset, offset + 4);
    const size = u32(bytes, offset + 4);
    const start = offset + 8;
    if (start + size > bytes.length) return null;
    if (id === "fmt ") fmt = bytes.subarray(offset, start + size);
    if (id === "data") return { header: bytes.subarray(0, offset), pcm: bytes.subarray(start, start + size), fmt };
    offset = start + size + (size % 2);
  }
  return null;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Merge Edge MP3 chunks without invoking the legacy WAV parser. */
export async function mergeEdgeAudioBlobs(blobs: Blob[]): Promise<Blob> {
  if (blobs.length === 0) return new Blob([], { type: "audio/mpeg" });
  return new Blob(blobs, { type: "audio/mpeg" });
}

/** Legacy Node/WAV helper retained for compatibility; Edge UI uses the function above. */
export async function mergeAudioBlobs(blobs: Blob[], format: AudioFormat): Promise<Blob> {
  if (blobs.length === 0) return new Blob([], { type: format === "mp3" ? "audio/mpeg" : "audio/wav" });
  if (format === "mp3" || blobs.length === 1) return new Blob(blobs, { type: blobs[0].type });
  const parsed = await Promise.all(blobs.map(async (blob) => parseWav(new Uint8Array(await blob.arrayBuffer()))));
  if (parsed.some((part) => part === null)) return new Blob(blobs, { type: "audio/wav" });
  const parts = parsed as WavPart[];
  const firstFmt = parts[0].fmt;
  if (parts.some((part) => !firstFmt || !part.fmt || !arraysEqual(part.fmt, firstFmt))) {
    return new Blob(blobs, { type: "audio/wav" });
  }
  const header = parts[0].header;
  const pcm = concatBytes(parts.map((part) => part.pcm));
  const out = new Uint8Array(header.length + 8 + pcm.length);
  out.set(header, 0);
  out.set(new TextEncoder().encode("data"), header.length);
  putU32(out, header.length + 4, pcm.length);
  out.set(pcm, header.length + 8);
  putU32(out, 4, out.length - 8);
  return new Blob([out], { type: "audio/wav" });
}

function arraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}
