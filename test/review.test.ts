import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answered, mentions, normalizeDomain, observe } from "../src/analyze.js";
import { normalizeConfig } from "../src/config.js";
import { diffRuns } from "../src/diff.js";
import { compareRunIds, loadRun, loadRuns, saveRun } from "../src/store.js";
import { htmlReport, runText } from "../src/report.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { track } from "../src/track.js";
import { result, run } from "./helpers.js";

describe("edge cases found in review", () => {
  it("finds brands in scripts written without spaces", () => {
    expect(mentions("トヨタは日本の会社です", "トヨタ")).toBe(true);
    expect(mentions("我喜欢华为手机", "华为")).toBe(true);
    expect(mentions("Acmeology", "Acme")).toBe(false);
  });

  it("matches IDN brand domains in the form sources come in", () => {
    expect(normalizeDomain("München.de")).toBe("xn--mnchen-3ya.de");
    const cfg = normalizeConfig({ queries: ["q"], brands: [{ name: "M", domains: ["münchen.de"] }] });
    const o = observe(result("q", "de", { text: "x", refs: [{ title: "t", link: "https://www.xn--mnchen-3ya.de/a" }] }), cfg.brands);
    expect(o.brands[0]).toMatchObject({ cited: true, position: 1 });
  });

  it("treats an empty page as a failure, not as 'no overview'", () => {
    const o = observe(result("q", "us", { status: "empty" }), []);
    expect(answered(o)).toBe(false);
    const A = run("2026-12-22T01-00-00Z", [result("q", "us", { text: "Acme", refs: [{ title: "a", link: "https://acme.com/" }] })]);
    const B = run("2026-12-23T01-00-00Z", [result("q", "us", { status: "empty" })]);
    expect(diffRuns(A, B)).toMatchObject({ compared: 0, skipped: 1, changes: [] });
  });

  it("does not report a lost citation when a link merely failed to resolve", () => {
    const A = run("2026-12-22T01-00-00Z", [result("q", "us", { text: "x", refs: [{ title: "a", link: "https://acme.com/" }, { title: "b", link: "https://b.com/" }] })]);
    const B = run("2026-12-23T01-00-00Z", [result("q", "us", { text: "x", refs: [{ title: "a", source: "Acme" }, { title: "b", link: "https://b.com/" }] })]);
    expect(diffRuns(A, B).changes).toEqual([]);
    // the other way round a gain is just as uncertain
    expect(diffRuns(B, A).changes).toEqual([]);
  });

  it("never overwrites a stored run with the same id", () => {
    const dir = mkdtempSync(join(tmpdir(), "aio-"));
    const r = run("2026-12-22T01-00-00Z", [result("q", "us", {})]);
    expect(saveRun(dir, r).id).toBe("2026-12-22T01-00-00Z");
    expect(saveRun(dir, r).id).toBe("2026-12-22T01-00-00Z-2");
    expect(saveRun(dir, r).id).toBe("2026-12-22T01-00-00Z-3");
    expect(readdirSync(join(dir, "runs")).sort()).toEqual(["2026-12-22T01-00-00Z-2.json", "2026-12-22T01-00-00Z-3.json", "2026-12-22T01-00-00Z.json"]);
    expect(loadRun(dir, "2026-12-22T01-00-00Z-2").id).toBe("2026-12-22T01-00-00Z-2");
  });

  it("survives a bad concurrency and a throwing callback, and needs only queries", async () => {
    const r = await track(
      { queries: ["a", "b"] },
      {
        concurrency: Number.NaN,
        search: async (p) => result(p.q, p.gl ?? "us", {}),
        onObservation: () => {
          throw new Error("boom");
        },
      },
    );
    expect(r.observations.map((o) => o.query)).toEqual(["a", "b"]);
    expect(r.config.countries).toEqual(["us"]);
  });

  it("orders same-second runs by their number and skips files that are not runs", () => {
    expect(["2026-12-22T01-00-00Z-10", "2026-12-22T01-00-00Z-2", "2026-12-22T01-00-00Z", "2026-12-21T01-00-00Z-3"].sort(compareRunIds)).toEqual([
      "2026-12-21T01-00-00Z-3",
      "2026-12-22T01-00-00Z",
      "2026-12-22T01-00-00Z-2",
      "2026-12-22T01-00-00Z-10",
    ]);
    const dir = mkdtempSync(join(tmpdir(), "aio-"));
    mkdirSync(join(dir, "runs"));
    writeFileSync(join(dir, "runs", "2026-12-22T01-00-00Z.json"), '{"config":{},"observations":[]}');
    expect(loadRuns(dir)).toEqual({ runs: [], skipped: ["2026-12-22T01-00-00Z"] });
  });

  it("does not compare a brand whose aliases or domains were edited between runs", () => {
    const cfgA = normalizeConfig({ queries: ["q"], brands: [{ name: "Acme" }] });
    const cfgB = normalizeConfig({ queries: ["q"], brands: [{ name: "Acme", aliases: ["Roadrunner"] }] });
    const r = result("q", "us", { text: "Roadrunner wins", refs: [{ title: "a", link: "https://a.com/" }] });
    expect(diffRuns(run("2026-12-22T01-00-00Z", [r], cfgA), run("2026-12-23T01-00-00Z", [r], cfgB)).changes).toEqual([]);
  });

  it("does not report a moved source when an earlier card merely failed to resolve", () => {
    const A = run("2026-12-22T01-00-00Z", [result("q", "us", { text: "x", refs: [{ title: "a", link: "https://acme.com/1" }, { title: "b", link: "https://acme.com/2" }] })]);
    const B = run("2026-12-23T01-00-00Z", [result("q", "us", { text: "x", refs: [{ title: "a" }, { title: "b", link: "https://acme.com/2" }] })]);
    expect(diffRuns(A, B).changes).toEqual([]);
  });

  it("does not report losses when some source cards never loaded", () => {
    const A = run("2026-12-22T01-00-00Z", [result("q", "us", { text: "x", refs: [{ title: "a", link: "https://acme.com/" }, { title: "b", link: "https://b.com/" }] })]);
    const B = run("2026-12-23T01-00-00Z", [result("q", "us", { text: "x", refs: [{ title: "b", link: "https://b.com/" }], missing: 1 })]);
    expect(diffRuns(A, B).changes).toEqual([]);
    expect(runText(B)).toContain("(1 more source did not load)");
  });

  it("does not call sources lost when an overview was captured without any", () => {
    const A = run("2026-12-22T01-00-00Z", [result("q", "us", { text: "Acme", refs: [{ title: "a", link: "https://acme.com/" }] })]);
    const B = run("2026-12-23T01-00-00Z", [result("q", "us", { text: "Acme" })]);
    expect(diffRuns(A, B).changes).toEqual([]);
    expect(diffRuns(B, A).changes).toEqual([]);
  });

  it("shows no totals delta against a run with failed searches", () => {
    const A = run("2026-12-22T01-00-00Z", [result("best crm", "us", { text: "Acme", refs: [{ title: "a", link: "https://acme.com/" }] })]);
    const B = run("2026-12-23T01-00-00Z", [result("best crm", "us", { status: "blocked", error: "refused" })]);
    const html = htmlReport([A, B], diffRuns(A, B));
    expect(html).not.toContain('class="down"');
    expect(html).not.toContain('class="up"');
  });
});
