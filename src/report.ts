import { answered, summarize } from "./analyze.js";
import { blind, gaps } from "./diff.js";
import type { Change, Observation, Run, RunDiff, RunSummary } from "./types.js";

// ---------- CSV ----------

/** One CSV cell. Text from the web that starts like a formula is defused for spreadsheets. */
export function csvCell(v: string | number | boolean | undefined): string {
  if (v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csv(rows: (string | number | boolean | undefined)[][]): string {
  return `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

/**
 * One row per query × country × brand: is the brand mentioned, cited, and where.
 * With no brands in the config: one row per query × country.
 */
export function brandsCsv(run: Run): string {
  const head = ["run", "query", "country", "status", "ai_overview", "brand", "mentioned", "cited", "source_position", "organic_position", "sources", "domains", "incomplete", "missing_sources", "unresolved_sources"];
  const rows: (string | number | boolean | undefined)[][] = [head];
  for (const o of run.observations) {
    const base = [run.id, o.query, o.country, o.status, o.aio];
    // "false" for a brand is certain only when the overview was read whole: the last columns say so.
    const tail = [o.sources.length, o.domains.join(" "), Boolean(o.incomplete), o.missing_sources ?? 0, o.unresolved_sources];
    if (!o.brands.length) rows.push([...base, "", "", "", "", "", ...tail]);
    for (const b of o.brands) {
      const known = answered(o);
      rows.push([...base, b.name, known ? b.mentioned : "", known ? b.cited : "", b.position, b.organic_position, ...tail]);
    }
  }
  return csv(rows);
}

/** One row per source card of every AI Overview in the run. */
export function sourcesCsv(run: Run): string {
  const rows: (string | number | boolean | undefined)[][] = [["run", "query", "country", "position", "domain", "site", "title", "link"]];
  for (const o of run.observations) {
    for (const s of o.sources) rows.push([run.id, o.query, o.country, s.position, s.domain, s.site, s.title, s.link]);
  }
  return csv(rows);
}

// ---------- terminal ----------

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, Math.max(1, n - 1)).trimEnd()}…` : s;
}

function pad(s: string, n: number): string {
  return s + " ".repeat(Math.max(0, n - s.length));
}

function brandCell(o: Observation): string {
  const parts = o.brands.flatMap((b) => {
    if (!b.mentioned && !b.cited) return [];
    const how = [b.mentioned ? "mentioned" : "", b.cited ? `cited #${b.position}` : ""].filter(Boolean).join(", ");
    return [`${b.name} (${how})`];
  });
  return parts.join("; ");
}

function changeLines(c: Change): string[] {
  const out: string[] = [];
  if (c.aio) out.push(`AI Overview ${c.aio}`);
  for (const b of c.brands) {
    if (b.mentioned) out.push(`${b.name}: ${b.mentioned === "gained" ? "now mentioned" : "no longer mentioned"}`);
    if (b.cited) out.push(`${b.name}: ${b.cited === "gained" ? "now cited" : "no longer cited"}`);
    if (b.position) out.push(`${b.name}: source #${b.position.from} → #${b.position.to}`);
  }
  if (c.domains_gained.length) out.push(`new sources: ${c.domains_gained.join(", ")}`);
  if (c.domains_lost.length) out.push(`gone: ${c.domains_lost.join(", ")}`);
  return out;
}

/** The diff as text lines, one block per changed query. */
export function diffText(d: RunDiff): string {
  const out: string[] = [`Changes ${d.from} → ${d.to} (${d.compared} compared${d.skipped ? `, ${d.skipped} skipped` : ""})`];
  if (!d.compared) out.push("  Nothing to compare: no query was answered in both runs.");
  else if (!d.changes.length) out.push("  No changes.");
  for (const c of d.changes) {
    out.push(`  [${c.country}] ${c.query}`);
    for (const l of changeLines(c)) out.push(`      ${l}`);
  }
  return out.join("\n");
}

/** A run as text for the terminal. */
export function runText(run: Run, diff?: RunDiff, width = 100): string {
  const s = summarize(run);
  const out: string[] = [];
  out.push(`Run ${run.id} · ${s.searches} searches · ${s.with_aio} with an AI Overview · ${s.answered - s.with_aio} without${s.failed ? ` · ${s.failed} failed` : ""}`);
  out.push("");
  const qw = Math.min(44, Math.max(12, ...run.observations.map((o) => o.query.length)));
  for (const o of run.observations) {
    const state = !answered(o) ? o.status.toUpperCase() : o.aio ? (o.sources.length ? `AIO · ${o.sources.length} sources` : "AIO · sources not captured") + (o.incomplete ? " · incomplete" : "") : "no AIO";
    out.push(`${o.country}  ${pad(clip(o.query, qw), qw)}  ${state}`);
    if (!answered(o) && o.error) out.push(`    ${clip(o.error, width - 4)}`);
    const bc = brandCell(o);
    if (bc) out.push(`    brands:  ${bc}`);
    if (o.domains.length) out.push(`    sources: ${clip(o.domains.join(", "), width - 13)}`);
    if (o.aio && o.unresolved_sources) out.push(`    (${o.unresolved_sources} of ${o.sources.length} sources: site unknown)`);
    if (o.missing_sources) out.push(`    (${missingText(o.missing_sources)})`);
  }
  if (s.brands.length) {
    out.push("", `Brands (of ${s.with_aio} AI Overviews)`);
    const nw = Math.max(5, ...s.brands.map((b) => b.name.length));
    out.push(`  ${pad("brand", nw)}  visible  mentioned  cited  avg source #`);
    for (const b of s.brands) {
      out.push(`  ${pad(b.name, nw)}  ${pad(`${b.visibility}%`, 7)}  ${pad(String(b.mentioned), 9)}  ${pad(String(b.cited), 5)}  ${b.avg_position ?? "—"}`);
    }
  }
  if (s.top_domains.length) {
    out.push("", "Most cited domains");
    for (const d of s.top_domains.slice(0, 10)) out.push(`  ${pad(String(d.overviews), 3)} ${d.domain}`);
  }
  if (diff) out.push("", diffText(diff));
  return out.join("\n");
}

// ---------- HTML ----------

/** Escape text for HTML element content and attribute values. */
export function esc(s: string | number | undefined): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHref(link: string | undefined): string | undefined {
  if (!link) return undefined;
  try {
    const u = new URL(link);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function when(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

const CSS = `
:root{color-scheme:light dark;--fg:#1c1f24;--mut:#667085;--bg:#fff;--line:#e4e7ec;--soft:#f6f7f9;--ok:#067647;--okbg:#e7f6ec;--no:#b42318;--nobg:#fdecea;--warn:#93570b;--warnbg:#fdf3dc;--acc:#3b5bdb}
@media(prefers-color-scheme:dark){:root{--fg:#e6e8eb;--mut:#98a2b3;--bg:#14171c;--line:#2b3038;--soft:#1b1f26;--ok:#6ad19a;--okbg:#12301f;--no:#f59a90;--nobg:#3a1714;--warn:#f0c36d;--warnbg:#3a2b0c;--acc:#91a7ff}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);background:var(--bg)}
main{max-width:1100px;margin:0 auto;padding:28px 20px 60px}h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:36px 0 10px}
.sub{color:var(--mut);margin:0 0 20px}.cards{display:flex;flex-wrap:wrap;gap:12px}.card{flex:1 1 150px;background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.card b{display:block;font-size:24px;line-height:1.2}.card span{color:var(--mut);font-size:13px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);font-weight:600;white-space:nowrap}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap;margin:0 4px 4px 0}
.yes{background:var(--okbg);color:var(--ok)}.none{background:var(--soft);color:var(--mut)}.fail{background:var(--nobg);color:var(--no)}.chg{background:var(--warnbg);color:var(--warn)}
.mut{color:var(--mut)}.cc{text-transform:uppercase;font-size:12px;color:var(--mut);font-weight:600}
details{margin-top:6px}summary{cursor:pointer;color:var(--acc);font-size:13px}.aio{white-space:pre-wrap;background:var(--soft);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:8px 0;font-size:14px}
ol.src{margin:6px 0 0;padding-left:22px;font-size:14px}a{color:var(--acc);text-decoration:none}a:hover{text-decoration:underline}
ul.chg{margin:4px 0 0;padding-left:18px}footer{margin-top:44px;color:var(--mut);font-size:13px;border-top:1px solid var(--line);padding-top:14px}
.up{color:var(--ok)}.down{color:var(--no)}
`;

function delta(now: number, before: number | undefined, unit = ""): string {
  if (before === undefined || now === before) return "";
  const d = Math.round((now - before) * 10) / 10;
  return ` <span class="${d > 0 ? "up" : "down"}">${d > 0 ? "+" : "−"}${Math.abs(d)}${unit}</span>`;
}

function queryRow(o: Observation, change: Change | undefined): string {
  const state = !answered(o)
    ? `<span class="tag fail">${esc(o.status)}</span>`
    : o.aio
      ? `<span class="tag yes">AI Overview</span>${o.incomplete ? `<span class="tag chg">incomplete</span>` : ""}`
      : `<span class="tag none">no overview</span>`;
  const brands = o.brands
    .map((b) => {
      if (!answered(o) || !o.aio) return "";
      if (!b.mentioned && !b.cited) return `<span class="tag none">${esc(b.name)}: ${o.incomplete ? "not found (incomplete)" : blind(o) ? "not found (sources incomplete)" : "absent"}</span>`;
      const how = [b.mentioned ? "mentioned" : "", b.cited ? `cited #${b.position ?? "?"}` : ""].filter(Boolean).join(" · ");
      return `<span class="tag yes">${esc(b.name)}: ${esc(how)}</span>`;
    })
    .join("");
  const organic = o.brands
    .filter((b) => b.organic_position)
    .map((b) => `${esc(b.name)} #${esc(b.organic_position)}`)
    .join(", ");
  const sources = o.sources
    .map((s) => {
      const href = safeHref(s.link);
      const title = href ? `<a href="${esc(href)}" rel="noopener noreferrer nofollow" target="_blank">${esc(s.title)}</a>` : esc(s.title);
      const where = s.domain ? esc(s.domain) : `${s.site ? `${esc(s.site)} ` : ""}(link not resolved)`;
      return `<li>${title} <span class="mut">— ${where}</span></li>`;
    })
    .join("");
  const detail = o.aio
    ? `<details><summary>Overview text and ${o.sources.length ? `${o.sources.length} sources` : "no sources captured"}</summary><div class="aio">${esc(o.text)}</div>${sources ? `<ol class="src">${sources}</ol>` : ""}${o.missing_sources ? `<div class="mut">${missingText(o.missing_sources)}</div>` : ""}</details>`
    : !answered(o) && o.error
      ? `<div class="mut">${esc(o.error)}</div>`
      : "";
  const chg = change ? `<ul class="chg">${changeLines(change).map((l) => `<li><span class="tag chg">changed</span>${esc(l)}</li>`).join("")}</ul>` : "";
  return `<tr><td><span class="cc">${esc(o.country)}</span></td><td><b>${esc(o.query)}</b>${o.location ? `<div class="mut">seen from ${esc(o.location)}</div>` : ""}${detail}${chg}</td><td>${state}</td><td>${brands}${organic ? `<div class="mut">organic: ${organic}</div>` : ""}</td><td>${o.domains.slice(0, 6).map(esc).join("<br>")}${o.domains.length > 6 ? `<br><span class="mut">+${o.domains.length - 6} more</span>` : ""}</td></tr>`;
}

/**
 * A self-contained HTML report: the latest run in full, what changed since the run before it,
 * and each brand's visibility over the stored runs. `runs` must be oldest first.
 */
export function htmlReport(runs: Run[], diff?: RunDiff): string {
  const run = runs[runs.length - 1];
  if (!run) throw new TypeError("No runs to report.");
  const sums: RunSummary[] = runs.map((r) => summarize(r));
  const s = sums[sums.length - 1]!;
  // Totals of two runs are comparable only when both ran the same list and nothing failed;
  // otherwise a blocked search would look like lost visibility. The per-query diff still shows.
  const before = sums.length > 1 ? sums[sums.length - 2] : undefined;
  const sameBrands = (a: Run, b: Run) => JSON.stringify(a.config.brands) === JSON.stringify(b.config.brands);
  const prev = before && !before.failed && !s.failed && before.searches === s.searches && sameBrands(runs[runs.length - 2]!, run) ? before : undefined;
  // Likewise when an overview of either run was read only in part: what is missing there is not a loss.
  const pair = prev ? [runs[runs.length - 2]!, run] : [];
  const wholeText = pair.length > 0 && !pair.some((r) => gaps(r).captions || r.observations.some((o) => o.incomplete));
  const wholeSources = pair.length > 0 && !pair.some((r) => gaps(r).sources || r.observations.some(blind));
  const changeFor = new Map((diff?.changes ?? []).map((c) => [`${c.country}\u0000${c.query}`, c]));
  const pct = s.answered ? Math.round((s.with_aio / s.answered) * 100) : 0;

  const planned = run.config.queries.length * run.config.countries.length;
  const cards = [
    `<div class="card"><b>${s.searches}</b><span>searches (${s.searches < planned ? `stopped early, of ${planned}: ` : ""}${run.config.queries.length} queries × ${run.config.countries.length} ${run.config.countries.length === 1 ? "country" : "countries"})</span></div>`,
    `<div class="card"><b>${s.with_aio}${delta(s.with_aio, prev?.with_aio)}</b><span>showed an AI Overview (${pct}% of answered)</span></div>`,
    `<div class="card"><b>${s.answered - s.with_aio}</b><span>answered without one</span></div>`,
    `<div class="card"><b>${s.failed}</b><span>failed (Google refused or error)</span></div>`,
  ].join("");

  const brandRows = s.brands
    .map((b) => {
      const p = prev?.brands.find((x) => x.name === b.name);
      return `<tr><td><b>${esc(b.name)}</b></td><td class="n">${b.visibility}%${delta(b.visibility, wholeText && wholeSources ? p?.visibility : undefined, " pt")}</td><td class="n">${b.mentioned}${delta(b.mentioned, wholeText ? p?.mentioned : undefined)}</td><td class="n">${b.cited}${delta(b.cited, wholeSources ? p?.cited : undefined)}</td><td class="n">${b.avg_position ?? "—"}</td></tr>`;
    })
    .join("");
  const brandTable = s.brands.length
    ? `<h2>Brands</h2><p class="sub">Out of the ${s.with_aio} AI Overviews in this run. Visible = mentioned in the text or cited as a source.${wholeText || wholeSources ? " Coloured numbers: change since the previous run." : ""}</p><div class="scroll"><table><tr><th>Brand</th><th class="n">Visible</th><th class="n">Mentioned</th><th class="n">Cited</th><th class="n">Avg source #</th></tr>${brandRows}</table></div>`
    : "";

  const changes = diff
    ? `<h2>Changes since ${esc(when(runs[runs.length - 2]!.started_at))}</h2>${
        !diff.compared
          ? `<p class="sub">Nothing to compare: no query was answered in both runs.</p>`
          : diff.changes.length
            ? `<div class="scroll"><table><tr><th></th><th>Query</th><th>What changed</th></tr>${diff.changes
                .map((c) => `<tr><td><span class="cc">${esc(c.country)}</span></td><td>${esc(c.query)}</td><td>${changeLines(c).map(esc).join("<br>")}</td></tr>`)
                .join("")}</table></div>`
            : `<p class="sub">No changes in the ${diff.compared} searches answered in both runs.</p>`
      }${diff.skipped ? `<p class="mut">${diff.skipped} not compared: new, or the search failed in one of the runs.</p>` : ""}`
    : "";

  const queries = `<h2>Queries</h2><div class="scroll"><table><tr><th></th><th>Query</th><th>Result</th><th>Brands</th><th>Sources</th></tr>${run.observations
    .map((o) => queryRow(o, changeFor.get(`${o.country}\u0000${o.query}`)))
    .join("")}</table></div>`;

  const domains = s.top_domains.length
    ? `<h2>Most cited domains</h2><div class="scroll"><table><tr><th>Domain</th><th class="n">AI Overviews citing it</th></tr>${s.top_domains
        .map((d) => `<tr><td>${esc(d.domain)}</td><td class="n">${d.overviews}</td></tr>`)
        .join("")}</table></div>`
    : "";

  const names = s.brands.map((b) => b.name);
  const history =
    sums.length > 1
      ? `<h2>History</h2><p class="sub">${sums.length > 60 ? "The last 60 runs. " : ""}Brand columns: share of that run's AI Overviews where the brand was mentioned or cited.</p><div class="scroll"><table><tr><th>Run</th><th class="n">Searches</th><th class="n">AI Overviews</th><th class="n">Failed</th>${names
          .map((n) => `<th class="n">${esc(n)}</th>`)
          .join("")}</tr>${[...sums]
          .reverse()
          .slice(0, 60)
          .map(
            (r) =>
              `<tr><td>${esc(when(r.started_at))}</td><td class="n">${r.searches}</td><td class="n">${r.with_aio}</td><td class="n">${r.failed}</td>${names
                .map((n) => {
                  const b = r.brands.find((x) => x.name === n);
                  return `<td class="n">${b ? `${b.visibility}%` : "—"}</td>`;
                })
                .join("")}</tr>`,
          )
          .join("")}</table></div>`
      : "";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>AI Overview tracker — ${esc(when(run.started_at))}</title><style>${CSS}</style></head>
<body><main>
<h1>AI Overview tracker</h1>
<p class="sub">Run of ${esc(when(run.started_at))} · countries: ${esc(run.config.countries.join(", ").toUpperCase())}</p>
<div class="cards">${cards}</div>
${brandTable}
${changes}
${queries}
${domains}
${history}
<footer>Made with <a href="https://github.com/ProxyHatCom/ai-overview-tracker">ai-overview-tracker</a> ${esc(run.tool_version)}. AI Overviews differ between visits and locations: one run is one observation, the trend over runs is the signal.</footer>
</main></body></html>
`;
}

/** "3 more sources did not load". */
function missingText(n: number): string {
  return `${Number(n)} more source${Number(n) === 1 ? "" : "s"} did not load`;
}
