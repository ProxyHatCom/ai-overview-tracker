import type { SearchResult } from "google-serp-api";
import type { Brand, BrandResult, BrandSummary, Observation, Run, RunSummary, Source } from "./types.js";

/** Hostname without `www.`, lower case; undefined for anything that is not an http(s) URL. */
export function domainOf(link: string | undefined): string | undefined {
  if (!link) return undefined;
  try {
    const u = new URL(link);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    return host || undefined;
  } catch {
    return undefined;
  }
}

/** Google's own hosts: a link that still points there was not resolved to the source. */
function isGoogleRedirect(link: string): boolean {
  try {
    const u = new URL(link);
    return /(^|\.)google\.[a-z.]+$/.test(u.hostname) && /^\/(goto|url|search)\b/.test(u.pathname);
  } catch {
    return false;
  }
}

/** `acme.com` from whatever was typed: `https://www.Acme.com/pricing`, `acme.com/`, `*.acme.com`. */
export function normalizeDomain(input: string): string {
  let s = input.trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^\*\./, "");
  s = s.split(/[/?#]/)[0]!.replace(/:\d+$/, "").replace(/^www\./, "").replace(/\.$/, "");
  // Same form as the hosts of the sources: münchen.de becomes xn--mnchen-3ya.de.
  try {
    if (/[^\x00-\x7f]/.test(s)) s = new URL(`http://${s}`).hostname;
  } catch {
    // left as typed; the config check reports it
  }
  return s;
}

/** True when `host` is the brand domain or one of its subdomains. */
export function onDomain(host: string, brandDomain: string): boolean {
  return host === brandDomain || host.endsWith(`.${brandDomain}`);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

/**
 * True when `term` stands in `text` as a word of its own, in any case: `Acme` matches "Acme's plan"
 * and "(acme)", not "Acmeology". Spaces in the term match any whitespace.
 */
export function mentions(text: string, term: string): boolean {
  const t = term.trim();
  if (!t) return false;
  const body = t.split(/\s+/).map(escapeRegExp).join("\\s+");
  // Scripts written without spaces have no word edges to check: トヨタ in "トヨタは" is a mention.
  const chars = [...t];
  const before = UNSPACED.test(chars[0]!) ? "" : "(?<![\\p{L}\\p{N}])";
  const after = UNSPACED.test(chars[chars.length - 1]!) ? "" : "(?![\\p{L}\\p{N}])";
  return new RegExp(`${before}${body}${after}`, "iu").test(text);
}

function brandTerms(b: Brand): string[] {
  return [b.name, ...(b.aliases ?? [])].filter((t) => t && t.trim());
}

function brandResult(b: Brand, text: string, sources: Source[], organic: Observation["organic"]): BrandResult {
  const domains = (b.domains ?? []).map(normalizeDomain).filter(Boolean);
  const mentioned = brandTerms(b).some((t) => mentions(text, t));
  const src = sources.find((s) => s.domain && domains.some((d) => onDomain(s.domain!, d)));
  const org = organic.find((o) => domains.some((d) => onDomain(o.domain, d)));
  return {
    name: b.name,
    mentioned,
    cited: Boolean(src),
    ...(src ? { position: src.position } : {}),
    ...(org ? { organic_position: org.position } : {}),
  };
}

/** Turn one google-serp-api result into what the tracker stores about that query and country. */
export function observe(r: SearchResult, brands: Brand[]): Observation {
  const m = r.search_metadata;
  // "empty" is a results page with neither results nor an overview: what a block page or a
  // change in Google's markup looks like. It says nothing about the overview, so it is a failure.
  const failed = m.status !== "ok";
  const ao = failed ? undefined : r.ai_overview;
  const sources: Source[] = (ao?.references ?? []).map((ref, i) => {
    const link = ref.link && ref.link_resolved && !isGoogleRedirect(ref.link) ? ref.link : undefined;
    const domain = domainOf(link);
    return {
      position: i + 1,
      title: ref.title,
      ...(ref.source ? { site: ref.source } : {}),
      ...(link && domain ? { link, domain } : {}),
    };
  });
  const domains = [...new Set(sources.map((s) => s.domain).filter((d): d is string => Boolean(d)))];
  const organic = failed
    ? []
    : r.organic_results.flatMap((o) => {
        const domain = domainOf(o.link);
        return domain && !isGoogleRedirect(o.link) ? [{ position: o.position, domain }] : [];
      });
  const text = ao?.text ?? "";
  return {
    query: r.search_parameters.q,
    country: r.search_parameters.gl,
    status: m.status,
    ...(failed && r.error ? { error: r.error } : {}),
    aio: Boolean(ao),
    ...(ao ? { text } : {}),
    ...(ao?.incomplete ? { incomplete: true as const } : {}),
    sources,
    domains,
    unresolved_sources: sources.filter((s) => !s.domain).length,
    // Without an overview the text and sources are empty, so only the organic position can be set.
    brands: brands.map((b) => brandResult(b, text, sources, organic)),
    organic,
    ...(m.location ? { location: m.location } : {}),
    seconds: m.total_time_taken,
    exits_tried: m.exits_tried,
  };
}

/** True when Google answered the search, with or without an AI Overview. */
export function answered(o: Observation): boolean {
  return o.status === "ok";
}

/** Totals of one run: how many overviews there were, and each brand's share of them. */
export function summarize(run: Run, topDomains = 15): RunSummary {
  const obs = run.observations;
  const ok = obs.filter(answered);
  const withAio = ok.filter((o) => o.aio);
  const names = [...new Set([...run.config.brands.map((b) => b.name), ...obs.flatMap((o) => o.brands.map((b) => b.name))])];
  const brands: BrandSummary[] = names.map((name) => {
    const rows = withAio.flatMap((o) => o.brands.filter((b) => b.name === name));
    const positions = rows.flatMap((b) => (b.cited && b.position ? [b.position] : []));
    const visible = rows.filter((b) => b.mentioned || b.cited).length;
    return {
      name,
      mentioned: rows.filter((b) => b.mentioned).length,
      cited: rows.filter((b) => b.cited).length,
      visible,
      visibility: withAio.length ? Math.round((visible / withAio.length) * 1000) / 10 : 0,
      ...(positions.length ? { avg_position: Math.round((positions.reduce((a, b) => a + b, 0) / positions.length) * 10) / 10 } : {}),
    };
  });
  const counts = new Map<string, number>();
  for (const o of withAio) for (const d of o.domains) counts.set(d, (counts.get(d) ?? 0) + 1);
  const top_domains = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, topDomains)
    .map(([domain, overviews]) => ({ domain, overviews }));
  return {
    id: run.id,
    started_at: run.started_at,
    searches: obs.length,
    answered: ok.length,
    failed: obs.length - ok.length,
    with_aio: withAio.length,
    brands,
    top_domains,
  };
}
