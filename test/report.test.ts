import { describe, expect, it } from "vitest";
import { diffRuns } from "../src/diff.js";
import { brandsCsv, csvCell, htmlReport, runText, sourcesCsv } from "../src/report.js";
import { result, run } from "./helpers.js";

const A = run("2026-12-22T01-00-00Z", [
  result("best crm", "us", { text: "Globex leads", refs: [{ title: "Old", link: "https://old.com/" }] }),
  result("crm pricing", "us", {}),
]);
const B = run("2026-12-23T01-00-00Z", [
  result("best crm", "us", {
    text: 'Acme <script>alert(1)</script> & "Globex"',
    refs: [
      { title: "Acme <b>pricing</b>", link: "https://acme.com/p?a=1&b=2", source: "Acme" },
      { title: "=HYPERLINK(\"http://evil\")", source: "Evil, Inc" },
    ],
    organic: ["https://acme.com/"],
  }),
  result("crm pricing", "us", { status: "blocked", error: "Google refused this IP (/sorry captcha)." }),
]);

describe("csv", () => {
  it("quotes and defuses cells", () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(true)).toBe("true");
    expect(csvCell(undefined)).toBe("");
  });
  it("writes one row per brand and leaves failed searches blank", () => {
    const lines = brandsCsv(B).trimEnd().split("\r\n");
    expect(lines[0]).toBe("run,query,country,status,ai_overview,brand,mentioned,cited,source_position,organic_position,sources,domains,incomplete,missing_sources,unresolved_sources");
    expect(lines).toHaveLength(5);
    expect(lines[1]).toBe("2026-12-23T01-00-00Z,best crm,us,ok,true,Acme,true,true,1,1,2,acme.com,false,0,1");
    expect(lines[2]).toBe("2026-12-23T01-00-00Z,best crm,us,ok,true,Globex,true,false,,,2,acme.com,false,0,1");
    expect(lines[3]).toBe("2026-12-23T01-00-00Z,crm pricing,us,blocked,false,Acme,,,,,0,,false,0,0");
  });
  it("writes one row per source", () => {
    const lines = sourcesCsv(B).trimEnd().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe("2026-12-23T01-00-00Z,best crm,us,1,acme.com,Acme,Acme <b>pricing</b>,https://acme.com/p?a=1&b=2");
    expect(lines[2]).toBe(`2026-12-23T01-00-00Z,best crm,us,2,,"Evil, Inc","'=HYPERLINK(""http://evil"")",`);
  });
});

describe("htmlReport", () => {
  const html = htmlReport([A, B], diffRuns(A, B));
  it("escapes everything that came from the web", () => {
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Acme &lt;b&gt;pricing&lt;/b&gt;");
    expect(html).toContain('href="https://acme.com/p?a=1&amp;b=2"');
  });
  it("shows brands, changes, failures and history", () => {
    expect(html).toContain("Acme: mentioned · cited #1");
    expect(html).toContain("Changes since 2026-12-22 01:00 UTC");
    expect(html).toContain("Acme: now mentioned<br>Acme: now cited<br>new sources: acme.com");
    expect(html).not.toContain("gone:"); // one source of this run has no resolved link, so losses are not claimed
    expect(html).not.toContain("Globex: no"); // Globex is in both overviews: no change to report
    expect(html).toContain('<span class="tag fail">blocked</span>');
    expect(html).toContain("<h2>History</h2>");
    expect(html).toContain("link not resolved");
  });
  it("works for a single run without brands", () => {
    const solo = run("2026-12-23T01-00-00Z", [result("q", "us", { text: "t", refs: [{ title: "x", link: "https://x.org/" }] })], { queries: ["q"], brands: [], countries: ["us"] });
    const h = htmlReport([solo]);
    expect(h).not.toContain("<h2>Brands</h2>");
    expect(h).not.toContain("<h2>History</h2>");
    expect(h).toContain("x.org");
    expect(() => htmlReport([])).toThrow(/No runs/);
  });
});

describe("runText", () => {
  it("prints the table, the brand totals and the diff", () => {
    const t = runText(B, diffRuns(A, B));
    expect(t).toContain("2 searches · 1 with an AI Overview · 0 without · 1 failed");
    expect(t).toContain("brands:  Acme (mentioned, cited #1); Globex (mentioned)");
    expect(t).toContain("BLOCKED");
    expect(t).toContain("(1 of 2 sources: site unknown)");
    expect(t).toContain("Changes 2026-12-22T01-00-00Z → 2026-12-23T01-00-00Z (1 compared, 1 skipped)");
  });
});
