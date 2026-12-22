import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listRuns, loadRun, loadRuns, runId, saveRun } from "../src/store.js";
import { track } from "../src/track.js";
import { result } from "./helpers.js";

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "aiot-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("track", () => {
  it("searches every query in every country and keeps failures", async () => {
    const calls: string[] = [];
    const r = await track(
      { queries: ["a", "b"], brands: [{ name: "Acme", domains: ["acme.com"] }], countries: ["us", "de"] },
      {
        search: async (p) => {
          calls.push(`${p.gl}:${p.q}:${p.num}:${p.resolve_links}`);
          if (p.q === "b" && p.gl === "de") throw new Error("boom");
          if (p.q === "b") return result("b", p.gl!, { status: "blocked", error: "refused" });
          return result("a", p.gl!, { text: "Acme", refs: [{ title: "x", link: "https://acme.com/" }] });
        },
      },
    );
    expect(calls).toEqual(["us:a:10:sources", "us:b:10:sources", "de:a:10:sources", "de:b:10:sources"]);
    expect(r.observations.map((o) => [o.country, o.query, o.status, o.aio])).toEqual([
      ["us", "a", "ok", true],
      ["us", "b", "blocked", false],
      ["de", "a", "ok", true],
      ["de", "b", "error", false],
    ]);
    expect(r.observations[3]!.error).toBe("boom");
    expect(r.observations[0]!.brands[0]).toMatchObject({ mentioned: true, cited: true, position: 1 });
    expect(r.id).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z$/);
  });

  it("runs in parallel up to the limit and keeps the order", async () => {
    let live = 0;
    let peak = 0;
    const r = await track(
      { queries: ["1", "2", "3", "4", "5"], brands: [], countries: ["us"] },
      {
        concurrency: 2,
        resolveLinks: false,
        search: async (p) => {
          peak = Math.max(peak, ++live);
          await new Promise((res) => setTimeout(res, 10 * (6 - Number(p.q))));
          live--;
          expect(p.resolve_links).toBe(false);
          return result(p.q, "us", {});
        },
      },
    );
    expect(peak).toBe(2);
    expect(r.observations.map((o) => o.query)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("stops starting searches after abort and returns what is done", async () => {
    const ac = new AbortController();
    const r = await track(
      { queries: ["1", "2", "3"], brands: [], countries: ["us"] },
      { signal: ac.signal, search: async (p) => { if (p.q === "2") ac.abort(); return result(p.q, "us", {}); } },
    );
    expect(r.observations.map((o) => o.query)).toEqual(["1", "2"]);
  });

  it("rejects a bad config before searching", async () => {
    await expect(track({ queries: [], brands: [], countries: ["us"] }, { search: async () => result("x", "us") })).rejects.toThrow(/No queries/);
  });
});

describe("store", () => {
  it("saves, lists and loads runs oldest first", async () => {
    const dir = tmp();
    const search = async (p: { q: string; gl?: string }) => result(p.q, p.gl ?? "us", {});
    const one = await track({ queries: ["a"], brands: [], countries: ["us"] }, { search });
    const a = saveRun(dir, { ...one, id: runId(new Date("2026-12-22T01:02:03Z")) });
    const b = saveRun(dir, { ...one, id: runId(new Date("2026-12-23T01:02:03Z")) });
    const again = saveRun(dir, { ...one, id: b.id });
    expect(a.id).toBe("2026-12-22T01-02-03Z");
    expect(again.id).toBe("2026-12-23T01-02-03Z-2");
    expect(listRuns(dir)).toEqual([a.id, b.id, again.id]);
    expect(loadRun(dir, a.id).observations).toHaveLength(1);
    expect(readdirSync(join(dir, "runs")).some((n) => n.endsWith(".tmp"))).toBe(false);
  });
  it("skips broken files and refuses odd ids", () => {
    const dir = tmp();
    expect(listRuns(dir)).toEqual([]);
    const one = { id: "2026-12-22T01-02-03Z", tool_version: "t", started_at: "", finished_at: "", config: { queries: ["a"], brands: [], countries: ["us"] }, observations: [] };
    saveRun(dir, one);
    writeFileSync(join(dir, "runs", "2026-12-23T01-02-03Z.json"), "{ nope");
    writeFileSync(join(dir, "runs", "notes.json"), "{}");
    const { runs, skipped } = loadRuns(dir);
    expect(runs.map((r) => r.id)).toEqual(["2026-12-22T01-02-03Z"]);
    expect(skipped).toEqual(["2026-12-23T01-02-03Z"]);
    expect(() => loadRun(dir, "../../etc/passwd")).toThrow(/not a run id/);
  });
});
