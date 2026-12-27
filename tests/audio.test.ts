import { describe, it, expect } from "vitest";
import { mergeAudioBlobs, mergeEdgeAudioBlobs } from "../client/src/audio.js";
import { concatWav } from "../server/src/routes.js";

function wav(pcmText: string): Buffer {
  const pcm = Buffer.from(pcmText, "ascii");
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16_000, 24);
  header.writeUInt32LE(32_000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

describe("audio merging", () => {
  it("concatenates MP3 bytes", async () => {
    const merged = await mergeAudioBlobs([new Blob(["one"]), new Blob(["two"])], "mp3");
    expect(Buffer.from(await merged.arrayBuffer()).toString()).toBe("onetwo");
  });

  it("uses the MP3-only merger for Edge chunks", async () => {
    const merged = await mergeEdgeAudioBlobs([new Blob(["one"], { type: "audio/mpeg" }), new Blob(["two"])]);
    expect(merged.type).toBe("audio/mpeg");
    expect(Buffer.from(await merged.arrayBuffer()).toString()).toBe("onetwo");
  });

  it("merges WAV data chunks and fixes RIFF sizes in the browser helper", async () => {
    const merged = await mergeAudioBlobs([new Blob([Uint8Array.from(wav("ab"))]), new Blob([Uint8Array.from(wav("cd"))])], "wav");
    const out = Buffer.from(await merged.arrayBuffer());
    expect(out.readUInt32LE(4)).toBe(out.length - 8);
    expect(out.readUInt32LE(40)).toBe(4);
    expect(out.subarray(44).toString()).toBe("abcd");
  });

  it("merges WAV data chunks on the server helper too", () => {
    const out = concatWav([wav("ab"), wav("cd")]);
    expect(out.readUInt32LE(4)).toBe(out.length - 8);
    expect(out.readUInt32LE(40)).toBe(4);
    expect(out.subarray(44).toString()).toBe("abcd");
  });
});
