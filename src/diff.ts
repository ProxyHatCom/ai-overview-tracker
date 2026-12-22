import { answered } from "./analyze.js";
import type { BrandChange, Change, Observation, Run, RunDiff } from "./types.js";

/**
 * How many sources of this overview are unknown to us: cards whose link did not resolve, or all of
 * them when the page was read before Google had drawn the source cards (an overview with none or
 * one marked incomplete).
 */
const blind = (o: Observation) => o.unresolved_sources > 0 || Boolean(o.incomplete) || (o.aio && o.sources.length === 0);

const key = (o: Observation) => `${o.country}\u0000${o.query}`;

/**
 * What changed from `prev` to `cur`, query by query. Only pairs Google answered in both runs are
 * compared: a search that failed says nothing about the overview, so it never shows up as a loss.
 * Source domains are compared only when both runs had an overview — when one appears or goes away,
 * that is the change, and its `aio` field says so. When some sources of one run have no resolved
 * link, or its overview was captured without any sources, domains missing on that side are not
 * reported as gained or lost. The same goes for mentions missing from an incomplete overview.
 */
export function diffRuns(prev: Run, cur: Run): RunDiff {
  const before = new Map(prev.observations.map((o) => [key(o), o]));
  const def = (r: Run) => new Map(r.config.brands.map((b) => [b.name, JSON.stringify([[...(b.aliases ?? [])].sort(), [...(b.domains ?? [])].sort()])]));
  const [defWas, defNow] = [def(prev), def(cur)];
  const redefined = new Set([...defNow].filter(([name, d]) => defWas.has(name) && defWas.get(name) !== d).map(([name]) => name));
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
    const change: Change = { query: now.query, country: now.country, brands: [], domains_gained: [], domains_lost: [] };
    if (was.aio !== now.aio) change.aio = now.aio ? "appeared" : "disappeared";
    for (const b of now.brands) {
      const p = was.brands.find((x) => x.name === b.name);
      // Added to the config between the runs, or its aliases or domains were edited: the two
      // results were measured differently, so a difference would say nothing about Google.
      if (!p || redefined.has(b.name)) continue;
      const bc: BrandChange = { name: b.name };
      // An unfinished text may stop before the brand: its "not mentioned" proves nothing.
      if (p.mentioned !== b.mentioned && !(b.mentioned ? was.incomplete : now.incomplete)) bc.mentioned = b.mentioned ? "gained" : "lost";
      // A source whose link did not resolve has no domain: with such sources on one side,
      // "cited" there may be a false "no", so a change in that direction is not reported.
      if (p.cited !== b.cited && !(b.cited ? blind(was) : blind(now))) bc.cited = b.cited ? "gained" : "lost";
      if (p.cited && b.cited && p.position && b.position && p.position !== b.position && !blind(was) && !blind(now)) {
        bc.position = { from: p.position, to: b.position };
      }
      if (bc.mentioned || bc.cited || bc.position) change.brands.push(bc);
    }
    if (was.aio && now.aio) {
      const a = new Set(was.domains);
      const c = new Set(now.domains);
      if (!blind(was)) change.domains_gained = now.domains.filter((d) => !a.has(d));
      if (!blind(now)) change.domains_lost = was.domains.filter((d) => !c.has(d));
    }
    if (change.aio || change.brands.length || change.domains_gained.length || change.domains_lost.length) changes.push(change);
  }
  return { from: prev.id, to: cur.id, compared, skipped, changes };
}
