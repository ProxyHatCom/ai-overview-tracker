import { describe, expect, it } from "vitest";
import { mentions } from "../src/analyze.js";
import { normalizeConfig } from "../src/config.js";
import { diffRuns } from "../src/diff.js";
import { brandsCsv, htmlReport } from "../src/report.js";
import { track } from "../src/track.js";
import type { Run } from "../src/types.js";
import { result, run, type Ref } from "./helpers.js";

const cfg = (d = "acme.com") => normalizeConfig({ queries: ["q"], brands: [{ name: "Acme", domains: [d] }], countries: ["us"] });
const refs = (...hosts: string[]): Ref[] => hosts.map((h) => ({ title: h, link: `https://${h}/p` }));
const at = (day: number, version: string, o: Parameters<typeof result>[2], c = cfg()): Run => ({
  ...run(`2026-12-2${day}T00-00-00Z`, [result("q", "us", o)], c),
  tool_version: version,
});
const brandRow = (a: Run, b: Run) => /<td><b>Acme<\/b>.*?<\/tr>/.exec(htmlReport([a, b], diffRuns(a, b)))![0];

describe("runs of older versions", () => {
  it("their unrecorded gaps are not reported as gains", () => {
    const a = at(1, "0.1.2", { text: "x", refs: refs("a.com") });
    const b = at(2, "0.1.3", { text: "x", refs: refs("a.com", "acme.com", "d.com") });
    expect(diffRuns(a, b).changes).toEqual([]);
    expect(brandRow(a, b)).not.toMatch(/class="up"/);
    expect(diffRuns({ ...a, tool_version: "0.1.3" }, b).changes[0]!.brands[0]!.cited).toBe("gained");
  });
  it("mentions: 0.1.1 could stop early, 0.1.2 could count captions", () => {
    const yes = { text: "Acme", refs: refs("a.com") };
    const no = { text: "x", refs: refs("a.com") };
    expect(diffRuns(at(1, "0.1.1", no), at(2, "0.1.3", yes)).changes).toEqual([]);
    expect(diffRuns(at(1, "0.1.2", yes), at(2, "0.1.3", no)).changes).toEqual([]);
    expect(diffRuns(at(1, "0.1.2", no), at(2, "0.1.3", yes)).changes[0]!.brands[0]!.mentioned).toBe("gained");
    expect(diffRuns(at(1, "0.1.3", yes), at(2, "0.1.3", no)).changes[0]!.brands[0]!.mentioned).toBe("lost");
  });
  it("a citation gone since an older run is still reported", () => {
    const d = diffRuns(at(1, "0.1.2", { text: "x", refs: refs("a.com", "acme.com") }), at(2, "0.1.3", { text: "x", refs: refs("a.com") }));
    expect(d.changes[0]!.brands[0]!.cited).toBe("lost");
  });
});

describe("overviews read only in part", () => {
  const full = at(1, "0.1.3", { text: "Acme", refs: refs("a.com", "acme.com") });
  it("give no coloured losses in the brand table", () => {
    expect(brandRow(full, at(2, "0.1.3", { text: "Acme", refs: refs("a.com"), missing: 2 }))).not.toMatch(/class="down"/);
    expect(brandRow(full, at(2, "0.1.3", { text: "It", refs: refs("a.com"), incomplete: true }))).not.toMatch(/class="down"/);
    expect(brandRow(full, at(2, "0.1.3", { text: "It", refs: refs("a.com") }))).toMatch(/class="down"/);
  });
  it("are marked in the CSV and not called absent in the report", () => {
    const b = at(2, "0.1.3", { text: "It", refs: refs("a.com"), incomplete: true, missing: 2 });
    expect(brandsCsv(b).split("\r\n")[1]).toMatch(/,true,2,0$/);
    expect(htmlReport([b])).toContain("Acme: not found (incomplete)");
  });
});

it("a card that shows only the parent site is not a lost subdomain", () => {
  const c = cfg("docs.acme.com");
  const a = at(1, "0.1.3", { text: "x", refs: refs("docs.acme.com") }, c);
  const b = at(2, "0.1.3", { text: "x", refs: [{ title: "t", link: "https://acme.com", resolved: false }] }, c);
  expect(diffRuns(a, b).changes).toEqual([]);
  expect(diffRuns(b, a).changes).toEqual([]);
});

it("mentions: neighbouring scripts, Korean particles, apostrophes, composed letters", () => {
  for (const [text, term] of [
    ["Notionは便利", "Notion"],
    ["使用Notion的团队", "Notion"],
    ["삼성은 좋다", "삼성"],
    ["Notion을 쓴다", "Notion"],
    ["McDonald\u2019s is", "McDonald's"],
    ["Cafe\u0301 Nero", "Caf\u00e9 Nero"],
  ] as const) expect(mentions(text, term), text).toBe(true);
  for (const [text, term] of [["Acmeology", "Acme"], ["삼성전자 주가", "삼성"], ["2Acme", "Acme"], ["asanas", "Asana"]] as const)
    expect(mentions(text, term), text).toBe(false);
});

it("a search function that returns nothing fails that search only", async () => {
  const r = await track(cfg(), { search: (async () => undefined) as never });
  expect(r.observations[0]!.status).toBe("error");
});
