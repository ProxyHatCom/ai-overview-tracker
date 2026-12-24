# ai-overview-tracker

[![CI](https://github.com/ProxyHatCom/ai-overview-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/ProxyHatCom/ai-overview-tracker/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/ai-overview-tracker)](https://www.npmjs.com/package/ai-overview-tracker)
[![license](https://img.shields.io/npm/l/ai-overview-tracker)](LICENSE)

**Which brands and sites does Google's AI Overview name for your queries — and what changed since last time?**

Give it a list of queries and brands. For every query and country it opens Google in a real Chrome, reads the AI Overview and tells you:

- whether an AI Overview was shown at all;
- which of your brands it **mentions** in the text, and which it **cites** as a source (and at what position);
- which domains it cites;
- what **changed** since the previous run.

Everything runs on your machine and stays in plain files: one JSON per run, a CSV for spreadsheets and one self-contained HTML report. No account, no dashboard, no per-query bill. The searching is done by [google-serp-api](https://github.com/ProxyHatCom/google-serp-api).

```console
$ npx ai-overview-tracker run
4 searches: 4 queries × us · brands: Asana, Trello, monday.com, ClickUp
[1/4] us "best project management software" — AI Overview, 4 sources (25.5s)
[2/4] us "asana vs trello" — AI Overview, 5 sources (18.5s)
[3/4] us "what is a kanban board" — AI Overview, 3 sources (18.8s)
[4/4] us "best crm for small business" — AI Overview, 3 sources (18.6s)

Run 2026-12-22T22-32-56Z · 4 searches · 4 with an AI Overview · 0 without

us  best project management software  AIO · 4 sources
    brands:  Asana (mentioned); monday.com (mentioned); ClickUp (mentioned)
    sources: forbes.com, youtube.com, zapier.com
us  asana vs trello                   AIO · 5 sources
    brands:  Asana (mentioned); Trello (mentioned)
    sources: youtube.com, forbes.com
us  what is a kanban board            AIO · 3 sources
    brands:  Asana (mentioned); Trello (mentioned); monday.com (mentioned); ClickUp (mentioned)
    sources: atlassian.com, en.wikipedia.org, youtube.com
us  best crm for small business       AIO · 3 sources
    brands:  monday.com (mentioned)
    sources: reddit.com, youtube.com, pcmag.com

Brands (of 4 AI Overviews)
  brand       visible  mentioned  cited  avg source #
  Asana       75%      3          0      —
  Trello      50%      2          0      —
  monday.com  75%      3          0      —
  ClickUp     50%      2          0      —

Most cited domains
  4   youtube.com
  2   forbes.com
  1   atlassian.com
  1   en.wikipedia.org
  1   pcmag.com
  1   reddit.com
  1   zapier.com

Changes 2026-12-22T22-30-04Z → 2026-12-22T22-32-56Z (4 compared)
  [us] asana vs trello
      ClickUp: no longer mentioned
```

That is a real run (US, December 2026), three minutes after the previous one — and one answer had already changed. Note what it shows: all four brands are named in the answers, yet none of their own sites is cited. Google sends the reader to Forbes, YouTube and Zapier instead.

The same run as `report.html`:

![The HTML report: brand table, changes, queries with sources, most cited domains, history](docs/report.png)

## Quick start

You need Node 20+ and Google Chrome (or run `npx patchright install chrome`). On a server without a screen install Xvfb (`apt install xvfb`).

**1. Get a proxy.** Google refuses almost every datacenter IP, and AI Overviews differ by country, so you need residential IPs in the countries you track. Any HTTP proxy works (`PROXY_URL`); with [ProxyHat](https://proxyhat.com/?utm_source=github&utm_medium=referral&utm_campaign=ai-overview-tracker) you get residential IPs in 150+ countries and the tool picks the country and switches exits for you:

```bash
export PROXYHAT_USERNAME=...   # proxy user from the ProxyHat dashboard
export PROXYHAT_PASSWORD=...
```

From a home connection you can try without a proxy; you will see your own country only.

**2. Say what to track.**

```bash
npx ai-overview-tracker init     # writes a sample tracker.json
```

```json
{
  "queries": ["best project management software", "asana vs trello", "what is a kanban board"],
  "brands": [
    { "name": "Asana", "domains": ["asana.com"] },
    { "name": "Trello", "domains": ["trello.com"], "aliases": ["Atlassian Trello"] },
    { "name": "monday.com", "domains": ["monday.com"], "aliases": ["Monday"] }
  ],
  "countries": ["us", "gb"]
}
```

List your own brand and the competitors you want to compare with. `brands` may be empty: then you just get the cited domains.

**3. Run it.**

```bash
npx ai-overview-tracker run
```

Run it again tomorrow, or next week: every run is compared with the one before.

No config file needed for a quick look:

```bash
npx ai-overview-tracker run -q "best crm for small business" -b "HubSpot=hubspot.com" -b "Zoho=zoho.com,Zoho CRM" --country us,de
```

## What you get

Everything is written to `./aio-tracker` (change with `--dir`):

| File | What is in it |
|---|---|
| `runs/<time>.json` | the full run: every AI Overview's text, sources, brands, status. One file per run, never rewritten |
| `report.html` | the latest run, changes since the previous one, history of each brand over the last 60 runs. One file, no scripts, opens offline |
| `brands.csv` | one row per query × country × brand: `mentioned`, `cited`, `source_position`, `organic_position`; the last columns say whether the overview or its sources were read only in part |
| `sources.csv` | one row per source of every AI Overview: position, domain, site, title, link |

What the words mean:

- **mentioned** — the brand's name or one of its aliases stands in the overview text as a whole word (any case, any alphabet). `Asana` does not match "asanas".
- **cited** — one of the brand's domains (or a subdomain of it) is among the overview's sources.
- **source #** — the place of the brand's first source in the list, from 1.
- **visible** — mentioned or cited. The percentage is out of the AI Overviews in the run, not out of all searches.
- **organic** — where the brand's domain stands in the ordinary results of the same page, for comparison.

A search that Google refused, or a page with neither results nor an overview, is marked as failed and is never counted as "the brand disappeared": the diff only compares searches that were answered in both runs.

## Commands

```
ai-overview-tracker init                    write a sample tracker.json
ai-overview-tracker run [options]           search every query, store the run, write the reports
ai-overview-tracker report [--dir <dir>]    rebuild the reports from the stored runs
ai-overview-tracker diff [<run> <run>]      what changed between two runs (default: the last two)
```

| Option | Meaning | Default |
|---|---|---|
| `-c, --config <file>` | queries, brands and countries | `./tracker.json` |
| `-q, --query <text>` | a query (repeatable); replaces the config's queries | |
| `-b, --brand <spec>` | a brand (repeatable): `"Acme=acme.com,Acme Inc"`; replaces the config's brands | |
| `--country <list>` | countries to search from: `us,gb,de` | `us` |
| `--hl <lang>` | interface language | each country's |
| `--concurrency <n>` | searches at once, 1–3, one Chrome each | `1` |
| `--no-resolve` | do not resolve source links: faster, but no source URLs, and some sources stay without a domain | |
| `--json` | print the run (or the diff) as JSON | |
| `-d, --dir <dir>` | where runs and reports live | `./aio-tracker` |

Exit code: `0` when Google answered at least one search, `2` when it refused all of them, `1` on other errors. Ctrl-C stops after the searches in flight and saves what is done.

| Variable | Meaning |
|---|---|
| `PROXYHAT_USERNAME` + `PROXYHAT_PASSWORD` | ProxyHat proxy user: country targeting and exit rotation |
| `PROXYHAT_API_KEY` | ProxyHat API key instead of the pair above |
| `PROXY_URL` | any other HTTP proxy, `http://user:pass@host:port` (no rotation, one country) |

## Running it on a schedule

The tool keeps no daemon; schedule it with whatever you have. Cron, once a day at 06:00:

```cron
0 6 * * * cd /srv/aio && PROXYHAT_USERNAME=... PROXYHAT_PASSWORD=... xvfb-run -a npx ai-overview-tracker run >> run.log 2>&1
```

Keep the `aio-tracker` folder between runs — it is the history. Each search loads a full Google page through your proxy, so count traffic before you put hundreds of queries on an hourly schedule.

## As a library

```ts
import { track, saveRun, loadRuns, diffRuns, htmlReport, closeBrowsers } from "ai-overview-tracker";

const run = await track(
  {
    queries: ["best project management software"],
    brands: [{ name: "Asana", domains: ["asana.com"] }],
    countries: ["us", "de"],
  },
  { concurrency: 2, onObservation: (o, done, total) => console.log(done, total, o.query, o.aio) },
);
await closeBrowsers();

for (const o of run.observations) {
  console.log(o.country, o.query, o.status, o.aio, o.brands, o.domains);
}

const { runs } = loadRuns("aio-tracker");          // earlier runs, oldest first
const saved = saveRun("aio-tracker", run);
const prev = runs[runs.length - 1];
const html = htmlReport([...runs, saved], prev ? diffRuns(prev, saved) : undefined);
```

`observe(searchResult, brands)` turns one google-serp-api result into an observation, if you already have the results. Types ship with the package.

## Known limitations

- **One run is one observation.** Google gives different AI Overviews to different visitors, places and minutes — the example above changed in three minutes. Read the trend over many runs, not a single difference.
- **AI Overviews only.** Google's separate AI Mode tab, Gemini, ChatGPT and Perplexity are not tracked.
- **Only what the page shows.** The tool opens a collapsed overview and reads the answer and the source cards it finds on the page — 8 to 10 per overview in our latest runs. It waits for all the cards Google announces; if some never load, the report says how many, and no citation is reported as lost. Also, the text sometimes includes interface labels.
- **An overview can come back unfinished.** Google writes it in steps. The tool waits for the end, but if Google does not finish within about 12 seconds the run keeps what is there and marks it "incomplete". Brands named further down may be missing from it, so mentions and sources absent from an incomplete overview are never reported as lost.
- **Some sources may lack a link.** Google hides source URLs behind redirects and answers each further one more slowly, up to half a minute and more for the last. The tool opens the sources' redirects for up to 45 seconds per search. A source that does not make it keeps its domain when the card shows the site (icon, or a YouTube/Reddit label), so it still counts as a citation, but has no `link`. One with neither is shown as "link not resolved" and is never used to report a lost citation.
- **Ads are not mentions.** Google places "Sponsored" blocks inside some overviews. They are left out of the text and the sources, so a brand that only advertises there is not counted. Captions of video cards are left out too.
- **A mention is a text match.** The tool does not understand the sentence: "avoid Acme" counts as a mention, and a short alias that is also a common word ("Monday", "Notion") will match that word too. Choose aliases with care.
- **Domains are hostnames.** `en.wikipedia.org` and `de.wikipedia.org` are counted separately; only `www.` is dropped. A brand's subdomains do count as the brand.
- **The first run after an update is compared with care.** Runs made with 0.1.2 or earlier did not note sources that failed to load, and could count ads or video captions as text. When one side of a comparison is such a run, new sources, new citations and lost mentions are not reported.
- **Slow by nature.** A search takes 20–60 seconds in a real browser, longer when Google makes it switch IPs; most of it goes into opening the sources' links. 100 queries in one country is an hour or more at the default concurrency.
- **Google may refuse.** Without residential IPs most searches fail. The tool switches exits but does not solve captchas; refused searches are reported as failed, not hidden.
- **Country, not city.** The proxy exit decides the city inside the country; the report shows where each search was seen from.
- **Google changes its page.** When the markup moves, AI Overviews can go undetected until [google-serp-api](https://github.com/ProxyHatCom/google-serp-api) is updated. A sudden drop to zero overviews across all queries is the sign; please open an issue.

## Development

```bash
npm install
npm test          # unit tests, no network
npm run build
```

## License

MIT. Not affiliated with Google. Made by [ProxyHat](https://proxyhat.com/?utm_source=github&utm_medium=referral&utm_campaign=ai-overview-tracker) — residential and mobile proxies.
