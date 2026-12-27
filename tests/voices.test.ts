import { describe, it, expect } from "vitest";
import { FALLBACK_VOICES, filterVoices, listLocales, listStyles, isNeural } from "../shared/voices.js";

describe("voice filtering", () => {
  it("fallback list is non-empty and well-formed", () => {
    expect(FALLBACK_VOICES.length).toBeGreaterThan(10);
    for (const v of FALLBACK_VOICES) {
      expect(v.shortName).toMatch(/^[a-z]{2}-[A-Z]{2}-/);
      expect(v.locale).toBeTruthy();
    }
  });

  it("filters by locale prefix", () => {
    const en = filterVoices(FALLBACK_VOICES, { locale: "en" });
    expect(en.length).toBeGreaterThan(0);
    expect(en.every((v) => v.locale.startsWith("en"))).toBe(true);
  });

  it("filters by gender and neural type", () => {
    const femaleNeural = filterVoices(FALLBACK_VOICES, { gender: "Female", voiceType: "Neural" });
    expect(femaleNeural.length).toBeGreaterThan(0);
    expect(femaleNeural.every((v) => v.gender === "Female" && isNeural(v))).toBe(true);
  });

  it("searches by query across name/styles", () => {
    const res = filterVoices(FALLBACK_VOICES, { query: "aria" });
    expect(res.some((v) => v.shortName.includes("Aria"))).toBe(true);
  });

  it("favorites-only filter", () => {
    const res = filterVoices(FALLBACK_VOICES, { favoritesOnly: true, favoriteIds: ["en-US-AriaNeural"] });
    expect(res).toHaveLength(1);
  });

  it("shows no favorites when no favorite ids are supplied", () => {
    expect(filterVoices(FALLBACK_VOICES, { favoritesOnly: true })).toHaveLength(0);
  });

  it("does not classify HD voices as Standard", () => {
    const hd = [{ ...FALLBACK_VOICES[0], shortName: "en-US-TestHD", voiceType: "HD" }];
    expect(filterVoices(hd, { voiceType: "Standard" })).toHaveLength(0);
  });

  it("hides voices that the Edge client cannot use", () => {
    const unsupported = { ...FALLBACK_VOICES[0], shortName: "en-US-StandardVoice", supported: false };
    expect(filterVoices([unsupported, FALLBACK_VOICES[1]], {})).toHaveLength(1);
  });

  it("lists locales and styles", () => {
    expect(listLocales(FALLBACK_VOICES)).toContain("en-US");
    expect(listStyles(FALLBACK_VOICES)).toContain("cheerful");
  });
});
