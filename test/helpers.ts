import type { SearchResult } from "google-serp-api";
import type { Run, TrackerConfig } from "../src/types.js";
import { observe } from "../src/analyze.js";
import { normalizeConfig } from "../src/config.js";

export interface Ref {
  title: string;
  link?: string;
  source?: string;
  resolved?: boolean;
}

/** A google-serp-api result as the engine returns it. */
export function result(
  q: string,
  gl: string,
  o: { status?: SearchResult["search_metadata"]["status"]; text?: string; refs?: Ref[]; organic?: string[]; error?: string; incomplete?: true; missing?: number } = {},
): SearchResult {
  return {
    search_metadata: {
      status: o.status ?? "ok",
      created_at: "2026-12-23T00:00:00.000Z",
      total_time_taken: 12.3,
      google_url: `https://www.google.com/search?q=${encodeURIComponent(q)}&gl=${gl}`,
      exits_tried: 1,
      location: "Austin, Texas",
    },
    search_parameters: { q, gl, hl: "en", num: 10, start: 0 },
    ...(o.text !== undefined || o.refs
      ? {
          ai_overview: {
            text: o.text ?? "",
            ...(o.incomplete ? { incomplete: true as const } : {}),
            ...(o.missing ? { missing_references: o.missing } : {}),
            references: (o.refs ?? []).map((r) => ({
              title: r.title,
              ...(r.source ? { source: r.source } : {}),
              ...(r.link ? { link: r.link } : {}),
              link_resolved: r.resolved ?? Boolean(r.link),
            })),
          },
        }
      : {}),
    organic_results: (o.organic ?? []).map((link, i) => ({ position: i + 1, title: `Result ${i + 1}`, link, link_resolved: true })),
    related_questions: [],
    related_searches: [],
    ...(o.error ? { error: o.error } : {}),
  };
}

export const CONFIG: TrackerConfig = normalizeConfig({
  queries: ["best crm", "crm pricing"],
  brands: [
    { name: "Acme", domains: ["acme.com"], aliases: ["Acme CRM"] },
    { name: "Globex", domains: ["https://www.globex.io/"] },
  ],
  countries: ["us"],
});

export function run(id: string, results: SearchResult[], config: TrackerConfig = CONFIG): Run {
  return {
    id,
    tool_version: "0.0.0-test",
    started_at: `${id.slice(0, 10)}T${id.slice(11, 19).replace(/-/g, ":")}.000Z`,
    finished_at: `${id.slice(0, 10)}T${id.slice(11, 19).replace(/-/g, ":")}.000Z`,
    config,
    observations: results.map((r) => observe(r, config.brands)),
  };
}
