import type { Voice } from "./types.js";

/**
 * Offline fallback voice list (subset of Microsoft voices) used by the
 * legacy Node development server when its voice endpoint is unavailable.
 * The PHP Edge endpoint has its own fallback list.
 */
export const FALLBACK_VOICES: Voice[] = [
  { name: "en-US-AriaNeural", shortName: "en-US-AriaNeural", locale: "en-US", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast", "customerservice"] },
  { name: "en-US-GuyNeural", shortName: "en-US-GuyNeural", locale: "en-US", gender: "Male", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "en-US-JennyNeural", shortName: "en-US-JennyNeural", locale: "en-US", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast", "customerservice"] },
  { name: "en-US-DavisNeural", shortName: "en-US-DavisNeural", locale: "en-US", gender: "Male", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "en-GB-SoniaNeural", shortName: "en-GB-SoniaNeural", locale: "en-GB", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "en-GB-RyanNeural", shortName: "en-GB-RyanNeural", locale: "en-GB", gender: "Male", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "en-AU-NatashaNeural", shortName: "en-AU-NatashaNeural", locale: "en-AU", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed"] },
  { name: "en-CA-LiamNeural", shortName: "en-CA-LiamNeural", locale: "en-CA", gender: "Male", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly"] },
  { name: "de-DE-KatjaNeural", shortName: "de-DE-KatjaNeural", locale: "de-DE", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "de-DE-ConradNeural", shortName: "de-DE-ConradNeural", locale: "de-DE", gender: "Male", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "fr-FR-DeniseNeural", shortName: "fr-FR-DeniseNeural", locale: "fr-FR", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "fr-FR-HenriNeural", shortName: "fr-FR-HenriNeural", locale: "fr-FR", gender: "Male", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "es-ES-ElviraNeural", shortName: "es-ES-ElviraNeural", locale: "es-ES", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed"] },
  { name: "es-MX-DaliaNeural", shortName: "es-MX-DaliaNeural", locale: "es-MX", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly"] },
  { name: "it-IT-ElsaNeural", shortName: "it-IT-ElsaNeural", locale: "it-IT", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed"] },
  { name: "pt-BR-FranciscaNeural", shortName: "pt-BR-FranciscaNeural", locale: "pt-BR", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed"] },
  { name: "ru-RU-SvetlanaNeural", shortName: "ru-RU-SvetlanaNeural", locale: "ru-RU", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "ru-RU-DmitryNeural", shortName: "ru-RU-DmitryNeural", locale: "ru-RU", gender: "Male", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "ja-JP-NanamiNeural", shortName: "ja-JP-NanamiNeural", locale: "ja-JP", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed"] },
  { name: "ko-KR-SunHiNeural", shortName: "ko-KR-SunHiNeural", locale: "ko-KR", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed"] },
  { name: "zh-CN-XiaoxiaoNeural", shortName: "zh-CN-XiaoxiaoNeural", locale: "zh-CN", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "zh-CN-YunxiNeural", shortName: "zh-CN-YunxiNeural", locale: "zh-CN", gender: "Male", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed", "newscast"] },
  { name: "hi-IN-SwaraNeural", shortName: "hi-IN-SwaraNeural", locale: "hi-IN", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly", "hopeful", "narration-relaxed"] },
  { name: "fi-FI-SelmaNeural", shortName: "fi-FI-SelmaNeural", locale: "fi-FI", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly"] },
  { name: "sv-SE-SofieNeural", shortName: "sv-SE-SofieNeural", locale: "sv-SE", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly"] },
  { name: "uk-UA-PolinaNeural", shortName: "uk-UA-PolinaNeural", locale: "uk-UA", gender: "Female", voiceType: "Neural", styleList: ["general", "cheerful", "sad", "whispering", "excited", "friendly"] },
];

export interface VoiceFilter {
  query?: string;
  locale?: string; // exact or prefix, e.g. "en" or "en-US"
  gender?: string;
  voiceType?: string; // "Neural" | "HD" | "Standard" | "all"
  style?: string;
  favoritesOnly?: boolean;
  favoriteIds?: Set<string> | string[];
}

export function isNeural(v: Voice): boolean {
  return /neural/i.test(v.voiceType || "") || /neural/i.test(v.shortName || "");
}

export function isHD(v: Voice): boolean {
  return /hd/i.test(v.voiceType || "") || /hd/i.test(v.shortName || "");
}

export function filterVoices(voices: Voice[], f: VoiceFilter): Voice[] {
  const q = (f.query ?? "").trim().toLowerCase();
  const favs = f.favoriteIds ? new Set(f.favoriteIds) : null;
  return voices.filter((v) => {
    if (v.supported === false) return false;
    if (f.favoritesOnly && (!favs || !favs.has(v.shortName))) return false;
    if (f.locale && !(v.locale === f.locale || v.locale.startsWith(f.locale + "-"))) return false;
    if (f.gender && v.gender !== f.gender) return false;
    if (f.voiceType && f.voiceType !== "all") {
      if (f.voiceType === "Neural" && !isNeural(v)) return false;
      if (f.voiceType === "HD" && !isHD(v)) return false;
      if (f.voiceType === "Standard" && (isNeural(v) || isHD(v))) return false;
    }
    if (f.style && f.style !== "general") {
      if (!v.styleList || !v.styleList.includes(f.style)) return false;
    }
    if (q) {
      const hay = `${v.shortName} ${v.locale} ${v.gender} ${v.voiceType} ${(v.styleList ?? []).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function listLocales(voices: Voice[]): string[] {
  return [...new Set(voices.map((v) => v.locale))].sort();
}

export function listStyles(voices: Voice[]): string[] {
  const s = new Set<string>(["general"]);
  for (const v of voices) for (const st of v.styleList ?? []) s.add(st);
  return [...s].sort();
}
