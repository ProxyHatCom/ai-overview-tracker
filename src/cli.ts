#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { closeBrowsers } from "google-serp-api";
import { answered } from "./analyze.js";
import { SAMPLE_CONFIG, normalizeConfig, parseBrandFlag, readConfigFile } from "./config.js";
import { diffRuns } from "./diff.js";
import { brandsCsv, diffText, htmlReport, runText, sourcesCsv } from "./report.js";
import { compareRunIds, listRuns, loadRun, loadRuns, saveRun, writeFileAtomic } from "./store.js";
import { MAX_CONCURRENCY, track } from "./track.js";
import type { Run } from "./types.js";
import { VERSION } from "./version.js";

const HELP = `ai-overview-tracker ${VERSION} — which brands and domains Google's AI Overviews mention for your queries.

Usage:
  ai-overview-tracker init                    write a sample tracker.json
  ai-overview-tracker run [options]           search every query, store the run, write the reports
  ai-overview-tracker report [--dir <dir>]    rebuild the reports from the stored runs
  ai-overview-tracker diff [<run> <run>]      what changed between two runs (default: the last two)

Options for run:
  -c, --config <file>   queries, brands and countries              default ./tracker.json
  -q, --query <text>    a query (repeatable); replaces the config's queries
  -b, --brand <spec>    a brand (repeatable): "Acme=acme.com,Acme Inc"; replaces the config's brands
      --country <list>  countries to search from: us,gb,de         default us
      --hl <lang>       interface language                         default: each country's
      --concurrency <n> searches at once, 1-3 (one Chrome each)    default 1
      --no-resolve      do not resolve source links (faster, but no source URLs and some domains missing)
      --json            print the run as JSON instead of the table

Common:
  -d, --dir <dir>       where runs and reports live                default ./aio-tracker
  -h, --help, --version

Files in <dir>: runs/<time>.json (one per run), report.html, brands.csv, sources.csv.
Exit code: 0 when Google answered at least one search, 2 when it refused all of them, 1 on other errors.

Proxy (needed in practice: Google refuses most datacenter IPs, and AI Overviews depend on the country):
  PROXYHAT_USERNAME + PROXYHAT_PASSWORD   or   PROXYHAT_API_KEY
  PROXY_URL=http://user:pass@host:port    any other HTTP proxy
Get residential IPs in 150+ countries: https://proxyhat.com/?ref=ai-overview-tracker
`;

const err = (m: string) => process.stderr.write(`${m}\n`);

/** Write report.html, brands.csv and sources.csv for the newest run in `dir`. */
function writeReports(dir: string, runs: Run[]): string[] {
  const run = runs[runs.length - 1]!;
  const prev = runs.length > 1 ? runs[runs.length - 2]! : undefined;
  const files: [string, string][] = [
    ["report.html", htmlReport(runs, prev ? diffRuns(prev, run) : undefined)],
    ["brands.csv", brandsCsv(run)],
    ["sources.csv", sourcesCsv(run)],
  ];
  mkdirSync(dir, { recursive: true });
  return files.map(([name, body]) => {
    const path = join(dir, name);
    writeFileAtomic(path, body);
    return path;
  });
}

function storedRuns(dir: string): Run[] {
  const { runs, skipped } = loadRuns(dir);
  for (const id of skipped) err(`Skipped runs/${id}.json: not a readable run file.`);
  return runs;
}

async function cmdRun(v: Record<string, unknown>): Promise<number> {
  const dir = (v.dir as string | undefined) ?? "aio-tracker";
  const configPath = (v.config as string | undefined) ?? "tracker.json";
  const queries = v.query as string[] | undefined;
  const brands = v.brand as string[] | undefined;
  let base: Record<string, unknown> = {};
  // Queries on the command line make the config file optional.
  if (v.config !== undefined || existsSync(configPath) || !queries?.length) base = readConfigFile(configPath);
  const config = normalizeConfig({
    ...base,
    ...(queries?.length ? { queries } : {}),
    ...(brands?.length ? { brands: brands.map(parseBrandFlag) } : {}),
    ...(v.country ? { countries: String(v.country).split(",") } : {}),
    ...(v.hl ? { hl: v.hl } : {}),
  });
  const concurrency = v.concurrency === undefined ? 1 : Number(v.concurrency);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY) throw new TypeError(`--concurrency must be 1-${MAX_CONCURRENCY}.`);

  const total = config.queries.length * config.countries.length;
  err(`${total} searches: ${config.queries.length} queries × ${config.countries.join(", ")}${config.brands.length ? ` · brands: ${config.brands.map((b) => b.name).join(", ")}` : ""}`);
  const stop = new AbortController();
  const onSigint = () => {
    if (stop.signal.aborted) process.exit(130);
    err("\nStopping after the searches in flight; what is done will be saved. Ctrl-C again to quit now.");
    stop.abort();
  };
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigint);
  let run: Run;
  try {
    run = await track(config, {
      concurrency,
      resolveLinks: !v["no-resolve"],
      signal: stop.signal,
      onObservation: (o, done, n) => {
        const state = !answered(o) ? o.status : o.aio ? `AI Overview, ${o.sources.length || "no"} sources` : "no AI Overview";
        err(`[${done}/${n}] ${o.country} "${o.query}" — ${state} (${o.seconds}s)`);
      },
    });
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigint);
    await closeBrowsers().catch(() => {});
  }
  if (!run.observations.length) {
    err("Stopped before any search finished; nothing saved.");
    return 130;
  }
  const before = storedRuns(dir);
  run = saveRun(dir, run);
  // Another run may have started later and finished first: order by start, not by who saved last.
  const all = [...before, run].sort((a, b) => compareRunIds(a.id, b.id));
  const prev = all[all.indexOf(run) - 1];
  const files = writeReports(dir, all);
  if (v.json) process.stdout.write(`${JSON.stringify(run, null, 2)}\n`);
  else console.log(`\n${runText(run, prev ? diffRuns(prev, run) : undefined, process.stdout.columns || 100)}`);
  err(`\nSaved ${join(dir, "runs", `${run.id}.json`)}\nReports: ${files.join(", ")}`);
  if (run.observations.some(answered)) return 0;
  return run.observations.every((o) => o.status === "blocked") ? 2 : 1;
}

function cmdReport(v: Record<string, unknown>): number {
  const dir = (v.dir as string | undefined) ?? "aio-tracker";
  const runs = storedRuns(dir);
  if (!runs.length) throw new TypeError(`No runs in ${join(dir, "runs")}. Make one with: ai-overview-tracker run`);
  const files = writeReports(dir, runs);
  const run = runs[runs.length - 1]!;
  const prev = runs[runs.length - 2];
  console.log(runText(run, prev ? diffRuns(prev, run) : undefined, process.stdout.columns || 100));
  err(`\nReports: ${files.join(", ")}`);
  return 0;
}

function cmdDiff(v: Record<string, unknown>, ids: string[]): number {
  const dir = (v.dir as string | undefined) ?? "aio-tracker";
  if (ids.length !== 0 && ids.length !== 2) throw new TypeError("diff takes two run ids, or none for the last two runs.");
  let pair = ids;
  if (!pair.length) {
    const all = listRuns(dir);
    if (all.length < 2) throw new TypeError(`Need two runs to compare; ${join(dir, "runs")} has ${all.length}.`);
    pair = all.slice(-2);
  }
  const d = diffRuns(loadRun(dir, pair[0]!), loadRun(dir, pair[1]!));
  if (v.json) process.stdout.write(`${JSON.stringify(d, null, 2)}\n`);
  else console.log(diffText(d));
  return 0;
}

function cmdInit(v: Record<string, unknown>): number {
  const path = (v.config as string | undefined) ?? "tracker.json";
  if (existsSync(path)) throw new TypeError(`${path} already exists; not overwriting it.`);
  writeFileSync(path, `${JSON.stringify(SAMPLE_CONFIG, null, 2)}\n`, { flag: "wx" });
  console.log(`Wrote ${path}. Put your queries and brands in it, then: ai-overview-tracker run`);
  return 0;
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        config: { type: "string", short: "c" },
        dir: { type: "string", short: "d" },
        query: { type: "string", short: "q", multiple: true },
        brand: { type: "string", short: "b", multiple: true },
        country: { type: "string" },
        hl: { type: "string" },
        concurrency: { type: "string" },
        "no-resolve": { type: "boolean" },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean" },
      },
    });
  } catch (e) {
    err(`${e instanceof Error ? e.message : String(e)}\nSee: ai-overview-tracker --help`);
    return 1;
  }
  const { values: v, positionals } = parsed;
  if (v.version) {
    console.log(VERSION);
    return 0;
  }
  const [cmd, ...rest] = positionals;
  if (v.help || !cmd) {
    process.stdout.write(HELP);
    return v.help ? 0 : 1;
  }
  try {
    if (cmd !== "diff" && rest.length) throw new TypeError(`Unexpected argument "${rest[0]}". Queries go in tracker.json or after -q.`);
    switch (cmd) {
      case "run":
        return await cmdRun(v);
      case "report":
        return cmdReport(v);
      case "diff":
        return cmdDiff(v, rest);
      case "init":
        return cmdInit(v);
      default:
        throw new TypeError(`Unknown command "${cmd}". See: ai-overview-tracker --help`);
    }
  } catch (e) {
    err(e instanceof TypeError ? e.message : String(e instanceof Error ? (e.stack ?? e.message) : e));
    return 1;
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    err(String(e instanceof Error ? (e.stack ?? e.message) : e));
    process.exitCode = 1;
  },
);
