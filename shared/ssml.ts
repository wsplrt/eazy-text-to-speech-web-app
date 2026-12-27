import type { SynthesizeRequest } from "./types.js";

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Map -100..100 rate to an SSML relative percentage. */
export function rateToSsml(rate = 0): string {
  const r = clamp(Math.round(rate), -100, 100);
  if (r === 0) return "0%";
  return `${r > 0 ? "+" : ""}${r}%`;
}

/** Map -50..50 pitch to SSML semitones. */
export function pitchToSsml(pitch = 0): string {
  const p = clamp(Math.round(pitch), -50, 50);
  if (p === 0) return "0st";
  return `${p > 0 ? "+" : ""}${p}st`;
}

export interface BuildSsmlOptions {
  voice: string;
  locale?: string;
  rate?: number;
  pitch?: number;
  volume?: number; // absolute Azure prosody volume, 0..100
  style?: string;
  styleDegree?: number;
}

/**
 * Build a complete Azure-compatible SSML document from plain text.
 * Speaking styles use Azure's mstts:express-as extension rather than a
 * non-standard style attribute on <voice>.
 */
export function buildSsml(text: string, opts: BuildSsmlOptions): string {
  const locale = opts.locale || localeFromVoice(opts.voice) || "en-US";
  const vol = clamp(Math.round(opts.volume ?? 100), 0, 100);
  const rate = rateToSsml(opts.rate ?? 0);
  const pitch = pitchToSsml(opts.pitch ?? 0);
  const body = escapeXml(text);
  const style = (opts.style ?? "").trim();
  const useStyle = Boolean(style && style !== "general");
  const prosody = `<prosody rate="${rate}" pitch="${pitch}" volume="${vol}">${body}</prosody>`;
  const content = useStyle
    ? `<mstts:express-as style="${escapeXml(style)}" styledegree="${Math.round(clamp(opts.styleDegree ?? 1, 0.01, 2) * 100) / 100}">${prosody}</mstts:express-as>`
    : prosody;
  const styleNamespace = useStyle ? ` xmlns:mstts="https://www.w3.org/2001/mstts"` : "";
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis"${styleNamespace} xml:lang="${escapeXml(locale)}"><voice name="${escapeXml(opts.voice)}">${content}</voice></speak>`;
}

/** Convert the short voice identifier used by the catalog to Read Aloud's form. */
export function edgeVoiceName(voice: string): string {
  const value = voice.trim();
  if (/^Microsoft Server Speech Text to Speech Voice \(.+,.+\)$/.test(value)) return value;
  const match = value.match(/^([a-z]{2,}(?:-[A-Z][a-z]{3})?)-([A-Z]{2,})-(.+Neural)$/);
  if (!match) return value;
  let [, language, region, name] = match;
  const separator = name.indexOf("-");
  if (separator >= 0) {
    region += `-${name.slice(0, separator)}`;
    name = name.slice(separator + 1);
  }
  return `Microsoft Server Speech Text to Speech Voice (${language}-${region}, ${name})`;
}

function signed(value: number, suffix: string): string {
  return `${value >= 0 ? "+" : ""}${value}${suffix}`;
}

/**
 * Build SSML in the form expected by Microsoft Edge Read Aloud. The numeric
 * API keeps the original -100..100 rate, -50..50 pitch and 0..100 volume
 * controls; pitch semitones are mapped to Hz and volume to a relative percent.
 * Azure speaking-style extensions are intentionally not emitted.
 */
export function buildEdgeSsml(text: string, opts: BuildSsmlOptions): string {
  const locale = opts.locale || localeFromVoice(opts.voice) || "en-US";
  const rateValue = clamp(Math.round(opts.rate ?? 0), -100, 100);
  const pitchValue = clamp(Math.round((opts.pitch ?? 0) * 100), -5000, 5000);
  const volumeValue = clamp(Math.round(opts.volume ?? 100), 0, 100) - 100;
  const prosody = `<prosody rate="${signed(rateValue, "%")}" pitch="${signed(pitchValue, "Hz")}" volume="${signed(volumeValue, "%")}">${escapeXml(text)}</prosody>`;
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${escapeXml(locale)}"><voice name="${escapeXml(edgeVoiceName(opts.voice))}">${prosody}</voice></speak>`;
}

export function localeFromVoice(voice: string): string | null {
  const longName = voice.match(/^Microsoft Server Speech Text to Speech Voice \(([^,()]+),/);
  if (longName) return longName[1].trim();
  const m = voice.match(/^([a-z]{2,}(?:-[A-Z][a-z]{3})?-[A-Z]{2,})/);
  return m ? m[1] : null;
}

/** Wrap plain selected text in a prosody fragment for the SSML editor. */
export function wrapProsody(
  text: string,
  kind: "rate" | "pitch" | "volume",
  value: string,
): string {
  return `<prosody ${kind}="${escapeXml(value)}">${escapeXml(text)}</prosody>`;
}

export function breakTag(ms: number): string {
  return `<break time="${clamp(Math.round(ms), 0, 10000)}ms"/>`;
}

export function emphasisTag(text: string, level: "strong" | "moderate" | "reduced" = "moderate"): string {
  return `<emphasis level="${level}">${escapeXml(text)}</emphasis>`;
}

/**
 * Validate the XML structure needed by the editor and API. This is deliberately
 * a small dependency-free validator: it checks quoted tags, matching nesting,
 * one <speak> root, and the presence of a <voice>. Azure remains the final
 * authority on whether a particular voice supports a particular tag.
 */
export function validateSsml(ssml: string): string | null {
  if (typeof ssml !== "string" || !ssml.trim()) return "SSML is empty.";
  const input = ssml.trim();
  if (/<!DOCTYPE|<!ENTITY|<script[\s>]/i.test(input)) return "SSML must not contain a DOCTYPE, ENTITY, or script element.";

  // Text outside the root (other than XML misc) is not well-formed SSML.
  const withoutMisc = input.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const rootStart = withoutMisc.search(/<speak[\s>]/i);
  if (rootStart < 0) return "SSML must start with a <speak> root element.";
  if (withoutMisc.slice(0, rootStart).trim()) return "SSML must start with a <speak> root element.";
  const closePattern = /<\/speak\s*>/gi;
  let lastClose: RegExpExecArray | null = null;
  for (let match = closePattern.exec(withoutMisc); match; match = closePattern.exec(withoutMisc)) lastClose = match;
  if (lastClose && withoutMisc.slice(lastClose.index + lastClose[0].length).trim()) return "SSML must not contain text after </speak>.";

  // XML requires every ampersand to begin a valid entity reference.
  for (let at = input.indexOf("&"); at >= 0; at = input.indexOf("&", at + 1)) {
    if (!/^&(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/.test(input.slice(at))) {
      return "SSML contains an unescaped or invalid & entity.";
    }
  }

  // Tokenize tags while respecting '>' inside quoted attribute values.
  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    const start = input.indexOf("<", i);
    if (start < 0) break;
    if (input.startsWith("<!--", start)) {
      const end = input.indexOf("-->", start + 4);
      if (end < 0) return "Unclosed XML comment.";
      tokens.push(input.slice(start, end + 3));
      i = end + 3;
      continue;
    }
    if (input.startsWith("<?", start)) {
      const end = input.indexOf("?>", start + 2);
      if (end < 0) return "Unclosed XML processing instruction.";
      tokens.push(input.slice(start, end + 2));
      i = end + 2;
      continue;
    }
    let quote = "";
    let end = -1;
    for (let j = start + 1; j < input.length; j++) {
      const ch = input[j];
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        end = j;
        break;
      }
    }
    if (end < 0 || quote) return "Unclosed or malformed XML tag.";
    tokens.push(input.slice(start, end + 1));
    i = end + 1;
  }

  const stack: string[] = [];
  let rootSeen = false;
  let rootClosed = false;
  let voiceSeen = false;
  for (const token of tokens) {
    if (token.startsWith("<!--") || token.startsWith("<?")) continue;
    if (/^<!/i.test(token)) return "SSML must not contain declarations.";
    const match = token.match(/^<\s*(\/?)\s*([A-Za-z_][\w:.-]*)([\s\S]*?)\/?\s*>$/);
    if (!match) return "Malformed XML tag.";
    const [, closing, rawName, rest] = match;
    const name = rawName.toLowerCase();
    const selfClosing = /\/\s*>$/.test(token);
    if (closing) {
      if (selfClosing) return "Malformed closing tag.";
      const expected = stack.pop();
      if (!expected || expected.toLowerCase() !== name) {
        return `Unbalanced </${rawName}> tag${expected ? ` (expected </${expected}>)` : " (no open tag)"}.`;
      }
      if (name === "speak") rootClosed = true;
      continue;
    }
    if (rootClosed || (stack.length === 0 && rootSeen)) return "SSML must contain exactly one root element.";
    if (!rootSeen) {
      if (name !== "speak") return "SSML must start with a <speak> root element.";
      rootSeen = true;
    }
    if (name === "voice") voiceSeen = true;
    if (!selfClosing) stack.push(rawName);
  }
  if (!rootSeen) return "SSML must start with a <speak> root element.";
  if (stack.length > 0 || !rootClosed) return `Unbalanced <${stack[stack.length - 1] ?? "speak"}> tag.`;
  if (!voiceSeen) return "SSML must contain a <voice> element.";
  return null;
}

/** Split long plain text on sentence/word boundaries, with a hard split for long words. */
export function chunkText(text: string, maxChars = 800): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const limit = Math.max(1, Math.floor(maxChars));
  if (clean.length <= limit) return [clean];
  const sentences = clean.match(/[^.!?]+[.!?]+["']?\s*|[^.!?]+$/g) ?? [clean];
  const chunks: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) chunks.push(cur.trim());
    cur = "";
  };
  for (const sentence of sentences) {
    const piece = sentence.trim();
    if (!piece) continue;
    if (piece.length <= limit) {
      if ((cur + " " + piece).trim().length > limit) flush();
      cur = (cur + " " + piece).trim();
      continue;
    }
    flush();
    const words = piece.split(" ");
    let part = "";
    for (const word of words) {
      if (word.length > limit) {
        if (part) { chunks.push(part); part = ""; }
        for (let at = 0; at < word.length; at += limit) chunks.push(word.slice(at, at + limit));
        continue;
      }
      if ((part + " " + word).trim().length > limit) {
        if (part) chunks.push(part);
        part = word;
      } else {
        part = (part + " " + word).trim();
      }
    }
    if (part) cur = part;
  }
  flush();
  return chunks;
}

/** Rough duration estimate: ~800 characters/minute at rate 0. */
export function estimateDurationSec(text: string, rate = 0): number {
  const chars = text.replace(/\s/g, "").length;
  const factor = Math.max(0.1, 1 + clamp(rate, -100, 100) / 100);
  return Math.max(0.5, (chars / (800 * factor)) * 60);
}

export function resolveSsml(req: SynthesizeRequest): { ssml: string; error?: string } {
  if (req.ssml !== undefined && typeof req.ssml !== "string") return { ssml: "", error: "Field 'ssml' must be a string." };
  if (req.text !== undefined && typeof req.text !== "string") return { ssml: "", error: "Field 'text' must be a string." };
  if (typeof req.voice !== "string" || !req.voice.trim()) return { ssml: "", error: "Field 'voice' is required." };
  if (req.ssml) {
    const err = validateSsml(req.ssml);
    if (err) return { ssml: "", error: err };
    return { ssml: req.ssml };
  }
  const text = (req.text ?? "").trim();
  if (!text) return { ssml: "", error: "Text is empty." };
  return {
    ssml: buildSsml(text, {
      voice: req.voice,
      locale: req.locale,
      rate: req.rate,
      pitch: req.pitch,
      volume: req.volume,
      style: req.style,
      styleDegree: req.styleDegree,
    }),
  };
}
