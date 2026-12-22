import { linkSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Run } from "./types.js";

/** Run id from its start time: `2026-12-23T01-40-07Z`. Sorts by time and is a safe file name. */
export function runId(started: Date): string {
  return `${started.toISOString().slice(0, 19).replace(/:/g, "-")}Z`;
}

const RUN_FILE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z(-\d+)?\.json$/;

/** Order of run ids: by time, then by the `-2`, `-3` … suffix as a number. */
export function compareRunIds(a: string, b: string): number {
  const [ta, tb] = [a.slice(0, 20), b.slice(0, 20)];
  if (ta !== tb) return ta < tb ? -1 : 1;
  return (Number(a.slice(21)) || 1) - (Number(b.slice(21)) || 1);
}

function isRun(v: unknown): v is Run {
  const r = v as Run;
  return Boolean(
    r && typeof r === "object" && typeof r.started_at === "string" &&
      r.config && Array.isArray(r.config.queries) && Array.isArray(r.config.brands) && Array.isArray(r.config.countries) &&
      Array.isArray(r.observations) &&
      r.observations.every(
        (o) => o && typeof o.query === "string" && typeof o.country === "string" && typeof o.status === "string" &&
          Array.isArray(o.brands) && Array.isArray(o.sources) && Array.isArray(o.domains),
      ),
  );
}

function runsDir(dir: string): string {
  return join(dir, "runs");
}

/** Write a file so that a crash never leaves half of it behind. */
export function writeFileAtomic(path: string, data: string): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

/** Ids of the stored runs, oldest first. */
export function listRuns(dir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(runsDir(dir));
  } catch {
    return [];
  }
  return names.filter((n) => RUN_FILE.test(n)).map((n) => n.slice(0, -5)).sort(compareRunIds);
}

export function loadRun(dir: string, id: string): Run {
  if (!RUN_FILE.test(`${id}.json`)) throw new TypeError(`"${id}" is not a run id (expected e.g. 2026-12-23T01-40-07Z).`);
  let raw: string;
  try {
    raw = readFileSync(join(runsDir(dir), `${id}.json`), "utf8");
  } catch {
    throw new TypeError(`No run ${id} in ${runsDir(dir)}.`);
  }
  let run: Run;
  try {
    run = JSON.parse(raw) as Run;
  } catch {
    throw new TypeError(`${id}.json is not a run file.`);
  }
  if (!isRun(run)) throw new TypeError(`${id}.json is not a run file.`);
  return { ...run, id };
}

/** Every stored run, oldest first. A file that cannot be read is skipped and named in `skipped`. */
export function loadRuns(dir: string): { runs: Run[]; skipped: string[] } {
  const runs: Run[] = [];
  const skipped: string[] = [];
  for (const id of listRuns(dir)) {
    try {
      runs.push(loadRun(dir, id));
    } catch {
      skipped.push(id);
    }
  }
  return { runs, skipped };
}

/** Store a run under `<dir>/runs/`. Two runs started in the same second get `-2`, `-3` … */
export function saveRun(dir: string, run: Run): Run {
  mkdirSync(runsDir(dir), { recursive: true });
  const tmp = join(runsDir(dir), `.${run.id}.${process.pid}.tmp`);
  try {
    for (let n = 1; ; n++) {
      const id = n === 1 ? run.id : `${run.id}-${n}`;
      const saved = { ...run, id };
      writeFileSync(tmp, `${JSON.stringify(saved, null, 2)}\n`);
      try {
        // A hard link fails when the name is taken, so a stored run is never overwritten.
        linkSync(tmp, join(runsDir(dir), `${id}.json`));
        return saved;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST" || n > 1000) throw err;
      }
    }
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      // nothing to clean up
    }
  }
}
