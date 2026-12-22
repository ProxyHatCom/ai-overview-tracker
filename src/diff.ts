import { answered, normalizeDomain } from "./analyze.js";
import type { BrandChange, Change, Observation, Run, RunDiff } from "./types.js";

/**
 * True when some sources of this overview are unknown to us: cards whose site we could not tell,
 * cards Google announced but never loaded, or all of them when the page was read before Google had drawn the source cards (an overview with none or
 * one marked incomplete).
 */
export const blind = (o: Observation) => o.unresolved_sources > 0 || Boolean(o.missing_sources) || Boolean(o.incomplete) || (o.aio && o.sources.length === 0);

/**
 * What runs of older versions cannot be trusted with. Before 0.1.3 source cards that never loaded were
 * not noted and video captions counted as text; before 0.1.2 neither unfinished texts nor ads were told apart.
 */
export function gaps(r: Run): { sources: boolean; captions: boolean; text: boolean } {
  const m = /^0\.1\.(\d+)$/.exec(r.tool_version ?? "");
  const patch = m ? Number(m[1]) : Infinity;
  return { sources: patch < 3, captions: patch < 3, text: patch < 2 };
}

/** The card of an unopened source may show the parent site: acme.com for a page on docs.acme.com. */
const hiddenUnder = (o: Observation, domain: string) => o.sources.some((s) => !s.link && s.domain && domain.endsWith(`.${s.domain}`));

const key = (o: Observation) => `${o.country}\u0000${o.query}`;

/**
 * What changed from `prev` to `cur`, query by query. Only pairs Google answered in both runs are
 * compared: a search that failed says nothing about the overview, so it never shows up as a loss.
 * Source domains are compared only when both runs had an overview — when one appears or goes away,
 * that is the change, and its `aio` field says so. When some sources of one run have no resolved
 * link, or its overview was captured without any sources, domains missing on that side are not
 * reported as gained or lost. The same goes for mentions missing from an incomplete overview, and
 * for runs of older versions, which did not record such gaps (see `gaps`).
 */
export function diffRuns(prev: Run, cur: Run): RunDiff {
  const before = new Map(prev.observations.map((o) => [key(o), o]));
  const def = (r: Run) => new Map(r.config.brands.map((b) => [b.name, JSON.stringify([[...(b.aliases ?? [])].sort(), [...(b.domains ?? [])].sort()])]));
  const [defWas, defNow] = [def(prev), def(cur)];
  const redefined = new Set([...defNow].filter(([name, d]) => defWas.has(name) && defWas.get(name) !== d).map(([name]) => name));
  const [gapsWas, gapsNow] = [gaps(prev), gaps(cur)];
  const domainsOf = new Map(cur.config.brands.map((b) => [b.name, (b.domains ?? []).map(normalizeDomain)]));
  const changes: Change[] = [];
  let compared = 0;
  let skipped = 0;
  for (const now of cur.observations) {
    const was = before.get(key(now));
    if (!was || !answered(was) || !answered(now)) {
      skipped++;
      continue;
    }
    compared++;
    const blindWas = gapsWas.sources || blind(was);
    const blindNow = gapsNow.sources || blind(now);
    const change: Change = { query: now.query, country: now.country, brands: [], domains_gained: [], domains_lost: [] };
    if (was.aio !== now.aio) change.aio = now.aio ? "appeared" : "disappeared";
    for (const b of now.brands) {
      const p = was.brands.find((x) => x.name === b.name);
      // Added to the config between the runs, or its aliases or domains were edited: the two
      // results were measured differently, so a difference would say nothing about Google.
      if (!p || redefined.has(b.name)) continue;
      const bc: BrandChange = { name: b.name };
      // An unfinished text may stop before the brand: its "not mentioned" proves nothing.
      // Text of an older run may hold captions or ads: a mention gone from it proves nothing either.
      const cut = b.mentioned
        ? was.incomplete || gapsWas.text || (gapsNow.captions && !gapsWas.captions)
        : now.incomplete || gapsNow.text || (gapsWas.captions && !gapsNow.captions) || (gapsWas.text && !gapsNow.text);
      if (p.mentioned !== b.mentioned && !cut) bc.mentioned = b.mentioned ? "gained" : "lost";
      // A source whose link did not resolve has no domain: with such sources on one side,
      // "cited" there may be a false "no", so a change in that direction is not reported.
      if (p.cited !== b.cited && !(b.cited ? blindWas : blindNow) && !(domainsOf.get(b.name) ?? []).some((d) => hiddenUnder(b.cited ? was : now, d))) bc.cited = b.cited ? "gained" : "lost";
      if (p.cited && b.cited && p.position && b.position && p.position !== b.position && !blindWas && !blindNow) {
        bc.position = { from: p.position, to: b.position };
      }
      if (bc.mentioned || bc.cited || bc.position) change.brands.push(bc);
    }
    if (was.aio && now.aio) {
      const a = new Set(was.domains);
      const c = new Set(now.domains);
      const parentOnly = (o: Observation, other: Observation, d: string) =>
        !o.sources.some((s) => s.link && s.domain === d) && other.domains.some((x) => x.endsWith(`.${d}`));
      if (!blindWas) change.domains_gained = now.domains.filter((d) => !a.has(d) && !hiddenUnder(was, d) && !parentOnly(now, was, d));
      if (!blindNow) change.domains_lost = was.domains.filter((d) => !c.has(d) && !hiddenUnder(now, d) && !parentOnly(was, now, d));
    }
    if (change.aio || change.brands.length || change.domains_gained.length || change.domains_lost.length) changes.push(change);
  }
  return { from: prev.id, to: cur.id, compared, skipped, changes };
}
