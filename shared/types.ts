export interface Voice {
  name: string; // e.g. "en-US-AriaNeural"
  shortName: string; // e.g. "en-US-AriaNeural"
  locale: string; // e.g. "en-US"
  gender: "Female" | "Male" | string;
  voiceType: string; // "Neural" | "Standard" | "HD" ...
  status?: string;
  styleList?: string[];
  displayName?: string;
  description?: string;
  /** False when the name cannot be used by the Edge Read Aloud client. */
  supported?: boolean;
}

export type AudioFormat = "mp3" | "wav";

export interface SynthesizeRequest {
  text?: string;
  ssml?: string;
  voice: string;
  locale?: string;
  rate?: number; // -100..100 (percent)
  pitch?: number; // -50..50 (semitones-ish, mapped to SSML)
  volume?: number; // 0..100
  style?: string;
  styleDegree?: number; // 1..2
  format?: AudioFormat;
}

export interface VoicesResponse {
  voices: Voice[];
  source: "edge" | "azure" | "cache" | "fallback" | "STALE";
  cachedAt?: string;
  count: number;
}

export const OUTPUT_FORMATS: Record<AudioFormat, string> = {
  mp3: "audio-16khz-32kbitrate-mono-mp3",
  wav: "riff-16khz-16bit-mono-pcm",
};

export const OUTPUT_MIME: Record<AudioFormat, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
};
