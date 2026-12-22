import { readFileSync } from "node:fs";
import { parseSerp } from "google-serp-api";
import { describe, expect, it } from "vitest";
import { observe } from "../src/analyze.js";
import { diffRuns } from "../src/diff.js";
import { runText, htmlReport } from "../src/report.js";
import { result, run } from "./helpers.js";

describe("ads inside an AI Overview", () => {
  it("do not count as a mention (saved live page, `best crm for small business`)", () => {
    const html = readFileSync(new URL("./fixtures/aio-ads.html", import.meta.url), "utf8");
    // ActiveCampaign is on the page only as an ad inside the overview.
    expect(html).toMatch(/Sponsored/);
    expect(html).toMatch(/ActiveCampaign/);
    const o = parseSerp(html, "https://www.google.com/search?q=x").aiOverview!;
    const refs = o.references.map((r) => ({ title: r.title, link: r.href }));
    const seen = observe(result("best crm", "us", { text: o.text, refs }), [
      { name: "ActiveCampaign", domains: ["activecampaign.com"] },
      { name: "top10.com", domains: ["top10.com"] },
      { name: "Pipedrive" },
    ]);
    expect(seen.brands.map((b) => [b.name, b.mentioned, b.cited])).toEqual([
      ["ActiveCampaign", false, false],
      ["top10.com", false, false],
      ["Pipedrive", true, false],
    ]);
  });
});

describe("an unfinished AI Overview", () => {
  const refs = [{ title: "a", link: "https://acme.com/" }];
  const full = result("best crm", "us", { text: "Globex leads. Acme is second.", refs });
  const cut = result("best crm", "us", { text: "Globex leads.", refs: [{ title: "g", link: "https://g.com/" }], incomplete: true });
  const [d1, d2] = ["2026-12-22T01-00-00Z", "2026-12-23T01-00-00Z"];

  it("never reports a mention or source as lost, nor as gained afterwards", () => {
    expect(diffRuns(run(d1, [full]), run(d2, [cut])).changes.flatMap((c) => [...c.brands, ...c.domains_lost])).toEqual([]);
    expect(diffRuns(run(d1, [cut]), run(d2, [full])).changes.flatMap((c) => [...c.brands, ...c.domains_gained])).toEqual([]);
  });

  it("is marked in the reports", () => {
    expect(runText(run(d1, [cut]))).toContain("AIO · 1 sources · incomplete");
    expect(htmlReport([run(d1, [cut])])).toContain(">incomplete<");
    expect(runText(run(d1, [full]))).not.toContain("incomplete");
  });
});
