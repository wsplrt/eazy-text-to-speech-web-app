import { describe, it, expect } from "vitest";
import { buildSsml, buildEdgeSsml, validateSsml, chunkText, resolveSsml, estimateDurationSec, escapeXml, localeFromVoice } from "../shared/ssml.js";

describe("SSML builder", () => {
  it("builds a valid speak document with prosody", () => {
    const ssml = buildSsml("Hello world", { voice: "en-US-AriaNeural", rate: 10, pitch: 2, volume: 90 });
    expect(ssml).toContain("<speak");
    expect(ssml).toContain('name="en-US-AriaNeural"');
    expect(ssml).toContain('rate="+10%"');
    expect(ssml).toContain('pitch="+2st"');
    expect(ssml).toContain('volume="90"');
    expect(validateSsml(ssml)).toBeNull();
  });

  it("escapes XML in text", () => {
    expect(escapeXml('<a> & "b"')).toBe("&lt;a&gt; &amp; &quot;b&quot;");
    const ssml = buildSsml("<script>alert(1)</script>", { voice: "en-US-AriaNeural" });
    expect(ssml).not.toContain("<script>alert");
  });

  it("adds style attributes only for non-general styles", () => {
    const styled = buildSsml("Hi", { voice: "en-US-AriaNeural", style: "cheerful", styleDegree: 2 });
    expect(styled).toContain('style="cheerful"');
    expect(styled).toContain("<mstts:express-as");
    expect(styled).toContain('styledegree="2"');
    expect(styled).toContain('xmlns:mstts="https://www.w3.org/2001/mstts"');
    expect(validateSsml(styled)).toBeNull();
    const plain = buildSsml("Hi", { voice: "en-US-AriaNeural", style: "general" });
    expect(plain).not.toContain("style=");
  });

  it("builds Edge Read Aloud SSML without legacy style extensions", () => {
    const ssml = buildEdgeSsml("Hello & goodbye", { voice: "en-US-AriaNeural", rate: 0, pitch: 2, volume: 90, style: "cheerful", styleDegree: 2 });
    expect(ssml).toContain("Microsoft Server Speech Text to Speech Voice (en-US, AriaNeural)");
    expect(ssml).toContain('rate="+0%"');
    expect(ssml).toContain('pitch="+200Hz"');
    expect(ssml).toContain('volume="-10%"');
    expect(ssml).toContain("Hello &amp; goodbye");
    expect(ssml).not.toContain("mstts");
    expect(ssml).not.toContain("styledegree");
    expect(validateSsml(ssml)).toBeNull();
  });

  it("derives Edge locales from short, script, and long voice names", () => {
    expect(localeFromVoice("en-US-AriaNeural")).toBe("en-US");
    expect(localeFromVoice("az-Latn-AZ-AvaNeural")).toBe("az-Latn-AZ");
    expect(localeFromVoice("Microsoft Server Speech Text to Speech Voice (zh-CN, XiaoxiaoNeural)")).toBe("zh-CN");
  });

  it("validates user SSML", () => {
    expect(validateSsml("")).toMatch(/empty/);
    expect(validateSsml("<voice>hi</voice>")).toMatch(/speak/);
    expect(validateSsml('<speak><voice name="x">hi</speak>')).toMatch(/Unbalanced/);
    expect(validateSsml('<speak><voice name="x">hi</voice></speak>')).toBeNull();
    expect(validateSsml('<speak><voice name="x">hi</prosody></voice></speak>')).toMatch(/Unbalanced/);
    expect(validateSsml('<speak><voice name="x">hi<break time="500ms"/></voice></speak>')).toBeNull();
    expect(validateSsml('<?xml version="1.0"?><speak><voice name="x">hi</voice></speak>')).toBeNull();
    expect(validateSsml('<!DOCTYPE speak><speak><voice name="x">hi</voice></speak>')).toMatch(/DOCTYPE/);
    expect(validateSsml('garbage<speak><voice name="x">hi</voice></speak>')).toMatch(/start/);
    expect(validateSsml('<speak><voice name="x">hi</voice></speak>trailing')).toMatch(/after/);
    expect(validateSsml('<speak><voice name="x">a & b</voice></speak>')).toMatch(/entity/);
  });

  it("resolveSsml prefers explicit SSML and validates it", () => {
    const bad = resolveSsml({ ssml: "<speak>oops", voice: "en-US-AriaNeural" });
    expect(bad.error).toBeTruthy();
    const good = resolveSsml({ text: "Hello", voice: "en-US-AriaNeural" });
    expect(good.error).toBeUndefined();
    expect(good.ssml).toContain("Hello");
  });
});

describe("chunking & estimates", () => {
  it("splits long text on sentence boundaries", () => {
    const text = Array.from({ length: 20 }, (_, i) => `Sentence number ${i}.`).join(" ");
    const chunks = chunkText(text, 100);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(100);
    expect(chunks.join(" ")).toContain("Sentence number 0");
    expect(chunks.join(" ")).toContain("Sentence number 19");
  });

  it("keeps short text in one chunk", () => {
    expect(chunkText("Short.", 800)).toEqual(["Short."]);
  });

  it("hard-splits an overlong word without exceeding the limit", () => {
    const chunks = chunkText("x".repeat(25), 10);
    expect(chunks).toHaveLength(3);
    expect(chunks.every((chunk) => chunk.length <= 10)).toBe(true);
    expect(chunks.join("")).toBe("x".repeat(25));
  });

  it("estimates duration and grows with rate", () => {
    const slow = estimateDurationSec("Hello world this is a test", -50);
    const fast = estimateDurationSec("Hello world this is a test", 50);
    expect(fast).toBeLessThan(slow);
    expect(Number.isFinite(estimateDurationSec("Hello", -100))).toBe(true);
  });
});
