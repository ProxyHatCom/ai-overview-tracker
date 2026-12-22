import { describe, expect, it } from "vitest";
import { diffRuns } from "../src/diff.js";
import { diffText } from "../src/report.js";
import { result, run } from "./helpers.js";

const A = run("2026-12-22T01-00-00Z", [
  result("best crm", "us", { text: "Globex leads", refs: [{ title: "a", link: "https://old.com/" }, { title: "b", link: "https://acme.com/" }] }),
  result("crm pricing", "us", { text: "Acme is cheap", refs: [{ title: "a", link: "https://same.com/" }] }),
  result("what is crm", "us", {}),
  result("crm software", "us", { text: "x", refs: [{ title: "a", link: "https://acme.com/" }] }),
]);

describe("diffRuns", () => {
  it("reports brand, position and source changes", () => {
    const B = run("2026-12-23T01-00-00Z", [
      result("best crm", "us", { text: "Acme leads", refs: [{ title: "b", link: "https://acme.com/" }, { title: "n", link: "https://new.com/" }] }),
      result("crm pricing", "us", { text: "Acme is cheap", refs: [{ title: "a", link: "https://same.com/" }] }),
      result("what is crm", "us", { text: "A CRM is…", refs: [{ title: "w", link: "https://wiki.org/" }] }),
      result("crm software", "us", {}),
    ]);
    const d = diffRuns(A, B);
    expect(d).toMatchObject({ from: A.id, to: B.id, compared: 4, skipped: 0 });
    expect(d.changes).toEqual([
      {
        query: "best crm",
        country: "us",
        brands: [
          { name: "Acme", mentioned: "gained", position: { from: 2, to: 1 } },
          { name: "Globex", mentioned: "lost" },
        ],
        domains_gained: ["new.com"],
        domains_lost: ["old.com"],
      },
      { query: "what is crm", country: "us", aio: "appeared", brands: [], domains_gained: [], domains_lost: [] },
      { query: "crm software", country: "us", aio: "disappeared", brands: [{ name: "Acme", cited: "lost" }], domains_gained: [], domains_lost: [] },
    ]);
    const text = diffText(d);
    expect(text).toContain("Acme: source #2 → #1");
    expect(text).toContain("AI Overview disappeared");
    expect(text).toContain("new sources: new.com");
  });

  it("never counts a failed search as a loss", () => {
    const B = run("2026-12-23T01-00-00Z", [
      result("best crm", "us", { status: "blocked", error: "refused" }),
      result("crm pricing", "us", { text: "Acme is cheap", refs: [{ title: "a", link: "https://same.com/" }] }),
      result("brand new query", "us", { text: "Acme", refs: [] }),
    ]);
    const d = diffRuns(A, B);
    expect(d.compared).toBe(1);
    expect(d.skipped).toBe(2);
    expect(d.changes).toEqual([]);
    expect(diffText(d)).toContain("No changes.");
  });

  it("keeps countries apart", () => {
    const us = run("2026-12-22T01-00-00Z", [result("best crm", "us", { text: "Acme", refs: [] })]);
    const de = run("2026-12-23T01-00-00Z", [result("best crm", "de", { text: "nothing", refs: [] })]);
    const d = diffRuns(us, de);
    expect(d.compared).toBe(0);
    expect(diffText(d)).toContain("Nothing to compare");
  });
});
