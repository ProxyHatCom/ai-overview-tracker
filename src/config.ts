import { readFileSync } from "node:fs";
import { normalizeDomain } from "./analyze.js";
import type { Brand, TrackerConfig } from "./types.js";

/** Most searches one run may make; a guard against a typo that would burn proxy traffic. */
export const MAX_SEARCHES = 2000;

function fail(msg: string): never {
  throw new TypeError(msg);
}

function strings(v: unknown, what: string): string[] {
  if (v === undefined || v === null) return [];
  const arr = typeof v === "string" ? [v] : v;
  if (!Array.isArray(arr)) fail(`${what} must be a list of strings.`);
  return (arr as unknown[]).map((x) => {
    if (typeof x !== "string") fail(`${what} must be a list of strings.`);
    return (x as string).trim();
  }).filter(Boolean);
}

function unique(list: string[], fold = (s: string) => s.toLowerCase()): string[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const k = fold(s);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function brand(v: unknown, i: number): Brand {
  if (typeof v === "string") v = { name: v };
  if (!v || typeof v !== "object" || Array.isArray(v)) fail(`brands[${i}] must be a name or an object with "name".`);
  const o = v as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim() : "";
  if (!name) fail(`brands[${i}] has no "name".`);
  const aliases = unique(strings(o.aliases, `brands[${i}].aliases`));
  const domains = unique(strings(o.domains ?? o.domain, `brands[${i}].domains`).map(normalizeDomain).filter(Boolean));
  for (const d of domains) {
    if (!/^[a-z0-9\u00a1-\uffff-]+(\.[a-z0-9\u00a1-\uffff-]+)+$/.test(d)) fail(`brands[${i}]: "${d}" is not a domain (expected something like acme.com).`);
  }
  return { name, ...(aliases.length ? { aliases } : {}), ...(domains.length ? { domains } : {}) };
}

/** Check a config object and fill the defaults. Throws a TypeError that says what is wrong. */
export function normalizeConfig(input: unknown): TrackerConfig {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("The config must be a JSON object.");
  const o = input as Record<string, unknown>;
  const queries = unique(strings(o.queries, "queries"), (s) => s);
  if (!queries.length) fail('No queries: add "queries": ["..."] to the config or pass -q "...".');
  for (const q of queries) if (q.length > 2048) fail("A query is longer than 2048 characters.");
  const rawBrands = o.brands === undefined || o.brands === null ? [] : o.brands;
  if (!Array.isArray(rawBrands)) fail("brands must be a list.");
  const brands = (rawBrands as unknown[]).map(brand);
  const names = brands.map((b) => b.name.toLowerCase());
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) fail(`Brand "${dup}" is listed twice.`);
  const countries = unique(strings(o.countries ?? o.country, "countries").map((c) => c.toLowerCase()));
  if (!countries.length) countries.push("us");
  for (const c of countries) if (!/^[a-z]{2}$/.test(c)) fail(`"${c}" is not a two-letter country code (us, de, gb ...).`);
  let hl: string | undefined;
  if (o.hl !== undefined && o.hl !== null && o.hl !== "") {
    if (typeof o.hl !== "string" || !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,4})?$/.test(o.hl.trim())) fail(`hl is not a language code: "${String(o.hl)}".`);
    hl = (o.hl as string).trim();
  }
  if (queries.length * countries.length > MAX_SEARCHES) {
    fail(`${queries.length} queries × ${countries.length} countries is more than ${MAX_SEARCHES} searches in one run; split the list.`);
  }
  return { queries, brands, countries, ...(hl ? { hl } : {}) };
}

/** Read `tracker.json` as it is, unchecked. */
export function readConfigFile(path: string): Record<string, unknown> {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    fail(`Cannot read ${path}. Create it with: ai-overview-tracker init`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch (err) {
    fail(`${path} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) fail(`${path} must hold a JSON object.`);
  return json as Record<string, unknown>;
}

/** Read and check `tracker.json`. */
export function loadConfig(path: string): TrackerConfig {
  return normalizeConfig(readConfigFile(path));
}

/**
 * A brand from the command line: `Acme`, `Acme=acme.com` or `Acme=acme.com,acme.io,Acme Inc`.
 * After `=`, anything with a dot and no space is a domain; the rest are aliases.
 */
export function parseBrandFlag(s: string): Brand {
  const eq = s.indexOf("=");
  const name = (eq < 0 ? s : s.slice(0, eq)).trim();
  const rest = eq < 0 ? [] : s.slice(eq + 1).split(",").map((x) => x.trim()).filter(Boolean);
  const domains = rest.filter((x) => /^\S+\.\S+$/.test(x));
  const aliases = rest.filter((x) => !/^\S+\.\S+$/.test(x));
  return { name, ...(aliases.length ? { aliases } : {}), ...(domains.length ? { domains } : {}) };
}

export const SAMPLE_CONFIG = {
  queries: ["best project management software", "asana vs trello", "what is a kanban board"],
  brands: [
    { name: "Asana", domains: ["asana.com"] },
    { name: "Trello", domains: ["trello.com"], aliases: ["Atlassian Trello"] },
    { name: "monday.com", domains: ["monday.com"], aliases: ["Monday"] },
  ],
  countries: ["us", "gb"],
};
