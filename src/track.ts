import { googleSearch, type SearchParams, type SearchResult } from "google-serp-api";
import { observe } from "./analyze.js";
import { normalizeConfig } from "./config.js";
import { runId } from "./store.js";
import type { Observation, Run, TrackerInput } from "./types.js";
import { VERSION } from "./version.js";

/**
 * Time for resolving the sources' links. Google holds each further link longer, up to half a
 * minute and more for the last of ten; waiting costs no traffic.
 */
const RESOLVE_BUDGET_MS = 45_000;

/** google-serp-api keeps at most three browsers; more workers would only wait with their timeout running. */
export const MAX_CONCURRENCY = 3;

export interface TrackOptions {
  /** Searches running at once, 1–3 (the engine keeps at most three browsers). Default 1. */
  concurrency?: number;
  /**
   * Resolve the sources' links to real URLs. Default true: without it the sources have no links,
   * and those whose card does not show the site have no domain either.
   */
  resolveLinks?: boolean;
  /** Give up on one search after this long. Default 120 s. */
  timeoutMs?: number;
  /** Called after every search, e.g. for a progress line. */
  onObservation?: (o: Observation, done: number, total: number) => void;
  /** The search function; google-serp-api's `googleSearch` unless you bring your own. */
  search?: (p: SearchParams, o?: { timeoutMs?: number; resolveBudgetMs?: number }) => Promise<SearchResult>;
  /** Stop starting new searches when this fires; the ones done so far are returned. */
  signal?: AbortSignal;
}

function failedResult(q: string, gl: string, hl: string | undefined, t0: number, error: string): SearchResult {
  return {
    search_metadata: {
      status: "error",
      created_at: new Date(t0).toISOString(),
      total_time_taken: Math.round((Date.now() - t0) / 100) / 10,
      google_url: "",
      exits_tried: 0,
    },
    search_parameters: { q, gl, hl: hl ?? "", num: 10, start: 0 },
    organic_results: [],
    related_questions: [],
    related_searches: [],
    error,
  };
}

/**
 * Search every query from every country once and note what each AI Overview says about the
 * brands. Returns the run; nothing is written to disk here (see `saveRun`). A search Google
 * refuses is kept with its status, so a later diff can tell "no overview" from "no answer".
 */
export async function track(config: TrackerInput, opts: TrackOptions = {}): Promise<Run> {
  const cfg = normalizeConfig(config);
  const search = opts.search ?? googleSearch;
  const wanted = Math.floor(opts.concurrency ?? 1);
  const concurrency = Number.isFinite(wanted) ? Math.min(MAX_CONCURRENCY, Math.max(1, wanted)) : 1;
  const started = new Date();
  // Country by country, so a warm browser for one country serves its whole list.
  const jobs = cfg.countries.flatMap((country) => cfg.queries.map((query) => ({ query, country })));
  const results: (Observation | undefined)[] = new Array(jobs.length).fill(undefined);
  let next = 0;
  let done = 0;

  const worker = async () => {
    for (;;) {
      if (opts.signal?.aborted) return;
      const i = next++;
      const job = jobs[i];
      if (!job) return;
      const t0 = Date.now();
      // The stored query and country are the ones asked for, whatever the search echoes back.
      const stored = (res: SearchResult): Observation => ({ ...observe(res, cfg.brands), query: job.query, country: job.country });
      let o: Observation;
      try {
        const res = await search(
          { q: job.query, gl: job.country, ...(cfg.hl ? { hl: cfg.hl } : {}), num: 10, resolve_links: opts.resolveLinks === false ? false : "sources" },
          { timeoutMs: opts.timeoutMs ?? 120_000, resolveBudgetMs: RESOLVE_BUDGET_MS },
        );
        o = stored(res);
      } catch (err) {
        o = stored(failedResult(job.query, job.country, cfg.hl, t0, err instanceof Error ? err.message : String(err)));
      }
      results[i] = o;
      done++;
      try {
        opts.onObservation?.(o, done, jobs.length);
      } catch {
        // a progress callback must not break the run
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));

  return {
    id: runId(started),
    tool_version: VERSION,
    started_at: started.toISOString(),
    finished_at: new Date().toISOString(),
    config: cfg,
    observations: results.filter((o): o is Observation => Boolean(o)),
  };
}
