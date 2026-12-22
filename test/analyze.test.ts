import { describe, expect, it } from "vitest";
import { domainOf, mentions, normalizeDomain, observe, onDomain, summarize } from "../src/analyze.js";
import { CONFIG, result, run } from "./helpers.js";

describe("mentions", () => {
  it("matches a whole word in any case", () => {
    expect(mentions("Tools like ACME and others", "Acme")).toBe(true);
    expect(mentions("Acme's plan (acme) is cheap", "acme")).toBe(true);
    expect(mentions("- Acme: best for teams", "Acme")).toBe(true);
  });
  it("does not match inside a longer word", () => {
    expect(mentions("Acmeology is a science", "Acme")).toBe(false);
    expect(mentions("the pacme tool", "Acme")).toBe(false);
    expect(mentions("Acme2 is different", "Acme")).toBe(false);
  });
  it("handles names with dots, spaces and non-latin letters", () => {
    expect(mentions("Try monday.com for boards", "monday.com")).toBe(true);
    expect(mentions("Try mondayXcom for boards", "monday.com")).toBe(false);
    expect(mentions("Acme   CRM\nis popular", "Acme CRM")).toBe(true);
    expect(mentions("Сервис Яндекс популярен", "яндекс")).toBe(true);
    expect(mentions("C++ and C# differ", "C++")).toBe(true);
  });
  it("is false for an empty term", () => {
    expect(mentions("anything", "  ")).toBe(false);
  });
});

describe("domains", () => {
  it("takes the hostname without www", () => {
    expect(domainOf("https://www.Example.com/a?b=1")).toBe("example.com");
    expect(domainOf("https://blog.example.com/")).toBe("blog.example.com");
    expect(domainOf("javascript:alert(1)")).toBeUndefined();
    expect(domainOf("not a url")).toBeUndefined();
    expect(domainOf(undefined)).toBeUndefined();
  });
  it("normalizes what a person types", () => {
    expect(normalizeDomain("https://www.Acme.com/pricing?x=1")).toBe("acme.com");
    expect(normalizeDomain("*.acme.com")).toBe("acme.com");
    expect(normalizeDomain(" acme.com:443/ ")).toBe("acme.com");
  });
  it("counts subdomains, not look-alikes", () => {
    expect(onDomain("acme.com", "acme.com")).toBe(true);
    expect(onDomain("docs.acme.com", "acme.com")).toBe(true);
    expect(onDomain("notacme.com", "acme.com")).toBe(false);
    expect(onDomain("acme.com.evil.io", "acme.com")).toBe(false);
  });
});

describe("observe", () => {
  const r = result("best crm", "us", {
    text: "Popular choices include Globex and HubSpot.\n- Globex: simple pricing",
    refs: [
      { title: "10 best CRMs", link: "https://www.reviewsite.com/best-crm", source: "ReviewSite" },
      { title: "Acme pricing", link: "https://docs.acme.com/pricing", source: "Acme" },
      { title: "Hidden one", source: "Somewhere" },
      { title: "Still a redirect", link: "https://www.google.com/goto?url=abc", resolved: true },
      { title: "Again reviewsite", link: "https://reviewsite.com/other" },
    ],
    organic: ["https://www.globex.io/", "https://acme.com/crm", "https://www.google.com/goto?url=zzz"],
  });
  const o = observe(r, CONFIG.brands);

  it("lists sources in Google's order with domains", () => {
    expect(o.aio).toBe(true);
    expect(o.sources.map((s) => [s.position, s.domain])).toEqual([
      [1, "reviewsite.com"],
      [2, "docs.acme.com"],
      [3, undefined],
      [4, undefined],
      [5, "reviewsite.com"],
    ]);
    expect(o.domains).toEqual(["reviewsite.com", "docs.acme.com"]);
    expect(o.unresolved_sources).toBe(2);
    expect(o.sources[2]!.site).toBe("Somewhere");
  });
  it("tells mentioned from cited", () => {
    expect(o.brands).toEqual([
      { name: "Acme", mentioned: false, cited: true, position: 2, organic_position: 2 },
      { name: "Globex", mentioned: true, cited: false, organic_position: 1 },
    ]);
  });
  it("keeps organic domains and drops unresolved redirects", () => {
    expect(o.organic).toEqual([
      { position: 1, domain: "globex.io" },
      { position: 2, domain: "acme.com" },
    ]);
  });
  it("reports no overview as answered without one", () => {
    const none = observe(result("crm pricing", "us", { organic: ["https://acme.com/"] }), CONFIG.brands);
    expect(none.aio).toBe(false);
    expect(none.status).toBe("ok");
    expect(none.text).toBeUndefined();
    expect(none.brands[0]).toEqual({ name: "Acme", mentioned: false, cited: false, organic_position: 1 });
  });
  it("does not trust anything from a failed search", () => {
    const bad = observe(result("best crm", "us", { status: "blocked", error: "Google refused this IP (/sorry captcha).", text: "Acme", refs: [{ title: "x", link: "https://acme.com" }] }), CONFIG.brands);
    expect(bad.aio).toBe(false);
    expect(bad.sources).toEqual([]);
    expect(bad.error).toMatch(/refused/);
    expect(bad.brands.every((b) => !b.mentioned && !b.cited)).toBe(true);
  });
  it("takes the site of an unresolved source from its card, but not as a link", () => {
    const u = observe(
      result("q", "us", {
        text: "t",
        refs: [
          { title: "x", link: "https://www.google.com/goto?url=abc", resolved: false },
          { title: "y", link: "https://www.acme.com", resolved: false },
        ],
      }),
      CONFIG.brands,
    );
    expect(u.sources[0]).toEqual({ position: 1, title: "x" });
    expect(u.sources[1]).toEqual({ position: 2, title: "y", domain: "acme.com" });
    expect(u.unresolved_sources).toBe(1);
    expect(u.brands[0]).toMatchObject({ cited: true, position: 2 });
  });
});

describe("summarize", () => {
  it("counts brands against the overviews seen", () => {
    const s = summarize(
      run("2026-12-23T01-00-00Z", [
        result("best crm", "us", { text: "Acme and Globex", refs: [{ title: "a", link: "https://acme.com/a" }, { title: "b", link: "https://x.org/" }] }),
        result("crm pricing", "us", { text: "Nothing here", refs: [{ title: "c", link: "https://x.org/c" }, { title: "d", link: "https://acme.com/d" }] }),
        result("what is crm", "us", {}),
        result("crm software", "us", { status: "blocked", error: "refused" }),
      ]),
    );
    expect(s).toMatchObject({ searches: 4, answered: 3, failed: 1, with_aio: 2 });
    expect(s.brands).toEqual([
      { name: "Acme", mentioned: 1, cited: 2, visible: 2, visibility: 100, avg_position: 1.5 },
      { name: "Globex", mentioned: 1, cited: 0, visible: 1, visibility: 50 },
    ]);
    expect(s.top_domains).toEqual([
      { domain: "acme.com", overviews: 2 },
      { domain: "x.org", overviews: 2 },
    ]);
  });
  it("is zero, not NaN, when there were no overviews", () => {
    const s = summarize(run("2026-12-23T01-00-00Z", [result("best crm", "us", {})]));
    expect(s.brands[0]!.visibility).toBe(0);
  });
});
