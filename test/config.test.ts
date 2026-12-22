import { describe, expect, it } from "vitest";
import { SAMPLE_CONFIG, normalizeConfig, parseBrandFlag } from "../src/config.js";

describe("normalizeConfig", () => {
  it("fills defaults and cleans input", () => {
    expect(
      normalizeConfig({ queries: [" best crm ", "best crm", "crm"], brands: ["Acme", { name: "Globex", domain: "https://WWW.Globex.io/x", aliases: ["GX", "gx"] }], country: "US" }),
    ).toEqual({
      queries: ["best crm", "crm"],
      brands: [{ name: "Acme" }, { name: "Globex", aliases: ["GX"], domains: ["globex.io"] }],
      countries: ["us"],
    });
    expect(normalizeConfig({ queries: ["q"] })).toEqual({ queries: ["q"], brands: [], countries: ["us"] });
  });
  it("accepts the sample config", () => {
    expect(normalizeConfig(SAMPLE_CONFIG).brands).toHaveLength(3);
  });
  it("says what is wrong", () => {
    expect(() => normalizeConfig({})).toThrow(/No queries/);
    expect(() => normalizeConfig([])).toThrow(/JSON object/);
    expect(() => normalizeConfig({ queries: ["q"], countries: ["usa"] })).toThrow(/two-letter/);
    expect(() => normalizeConfig({ queries: ["q"], brands: [{ domains: ["a.com"] }] })).toThrow(/no "name"/);
    expect(() => normalizeConfig({ queries: ["q"], brands: [{ name: "A", domains: ["not a domain"] }] })).toThrow(/not a domain/);
    expect(() => normalizeConfig({ queries: ["q"], brands: ["A", "a"] })).toThrow(/twice/);
    expect(() => normalizeConfig({ queries: ["q"], hl: "english!" })).toThrow(/language code/);
    expect(() => normalizeConfig({ queries: [1] })).toThrow(/list of strings/);
    const many = Array.from({ length: 1001 }, (_, i) => `q${i}`);
    expect(() => normalizeConfig({ queries: many, countries: ["us", "gb"] })).toThrow(/more than 2000/);
  });
});

describe("parseBrandFlag", () => {
  it("splits domains from aliases", () => {
    expect(parseBrandFlag("Acme")).toEqual({ name: "Acme" });
    expect(parseBrandFlag("Acme=acme.com")).toEqual({ name: "Acme", domains: ["acme.com"] });
    expect(parseBrandFlag("Acme = acme.com, acme.io ,Acme Inc")).toEqual({ name: "Acme", aliases: ["Acme Inc"], domains: ["acme.com", "acme.io"] });
  });
});
