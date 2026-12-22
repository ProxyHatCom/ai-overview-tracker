/** A brand to look for in AI Overviews. */
export interface Brand {
  /** Name as people write it, e.g. `Acme`. Matched in the overview text as a whole word, any case. */
  name: string;
  /** Other spellings to count as a mention: `Acme Inc`, `acme.io`. */
  aliases?: string[];
  /** The brand's sites, e.g. `acme.com`. A source on the domain or any subdomain counts as a citation. */
  domains?: string[];
}

/** What to track. This is the shape of `tracker.json`. */
export interface TrackerConfig {
  /** Search queries, exactly as you would type them into Google. */
  queries: string[];
  /** Brands to look for. Empty: the report still lists every cited domain. */
  brands: Brand[];
  /** Countries to search from, ISO 3166-1 alpha-2. Default `["us"]`. */
  countries: string[];
  /** Interface language for every country. Default: each country's main language. */
  hl?: string;
}

/** What `track` accepts: only `queries` is required, the rest gets the defaults. */
export type TrackerInput = Pick<TrackerConfig, "queries"> & Partial<TrackerConfig>;

/** How one search ended: the statuses of google-serp-api. */
export type SearchStatus = "ok" | "empty" | "blocked" | "error";

/** One source card of an AI Overview. */
export interface Source {
  /** 1-based place among the overview's sources, in Google's order. */
  position: number;
  title: string;
  /** Site name as Google shows it on the card. */
  site?: string;
  /** Real URL of the source, when it could be resolved. */
  link?: string;
  /** Hostname of the source without `www.`: from `link`, or from the card when the link did not resolve. */
  domain?: string;
}

/** What one AI Overview says about one brand. */
export interface BrandResult {
  name: string;
  /** The name or an alias appears in the overview text. */
  mentioned: boolean;
  /** One of the brand's domains is among the overview's sources. */
  cited: boolean;
  /** Place of the brand's first source among the sources (1 = first card). */
  position?: number;
  /** Place of the brand's first page in the ordinary results under the overview. */
  organic_position?: number;
}

/** One query searched from one country. */
export interface Observation {
  query: string;
  country: string;
  status: SearchStatus;
  /** Why the search failed, for `blocked` and `error`. */
  error?: string;
  /** Google showed an AI Overview. Always false when the search failed: check `status` first. */
  aio: boolean;
  /** The overview text. */
  text?: string;
  /** Google did not finish writing the overview in time: text and sources may be cut short. */
  incomplete?: true;
  sources: Source[];
  /** Distinct domains among the sources, in order of first appearance. */
  domains: string[];
  /** Sources whose site is unknown: the link did not resolve and the card does not show it (no `domain`). */
  unresolved_sources: number;
  /** Sources Google announced but did not load in time; they are not in `sources`. Absent when none. */
  missing_sources?: number;
  brands: BrandResult[];
  /** Domains of the ordinary results, by position. */
  organic: { position: number; domain: string }[];
  /** Where Google placed the exit IP, when it says. */
  location?: string;
  seconds: number;
  exits_tried: number;
}

/** One run of the whole query list. */
export interface Run {
  /** File name of the run without `.json`; sorts by time. */
  id: string;
  tool_version: string;
  started_at: string;
  finished_at: string;
  config: TrackerConfig;
  observations: Observation[];
}

export interface BrandChange {
  name: string;
  mentioned?: "gained" | "lost";
  cited?: "gained" | "lost";
  /** Place among the sources before and now, when the brand is cited in both runs and it moved. */
  position?: { from: number; to: number };
}

/** What changed for one query in one country between two runs. */
export interface Change {
  query: string;
  country: string;
  aio?: "appeared" | "disappeared";
  brands: BrandChange[];
  domains_gained: string[];
  domains_lost: string[];
}

export interface RunDiff {
  from: string;
  to: string;
  /** Query × country pairs answered in both runs. */
  compared: number;
  /** Pairs left out because the search failed in one of the runs or the pair is new. */
  skipped: number;
  changes: Change[];
}

/** One brand across a whole run. */
export interface BrandSummary {
  name: string;
  /** Overviews that mention the brand in their text. */
  mentioned: number;
  /** Overviews that cite one of the brand's domains. */
  cited: number;
  /** Overviews that do either. */
  visible: number;
  /** `visible` as a share of the overviews seen in this run, 0–100. */
  visibility: number;
  /** Mean place of the brand's first source, where cited. */
  avg_position?: number;
}

export interface RunSummary {
  id: string;
  started_at: string;
  searches: number;
  /** Searches Google answered (`ok` or `empty`). */
  answered: number;
  failed: number;
  /** Answered searches that showed an AI Overview. */
  with_aio: number;
  brands: BrandSummary[];
  /** Domains by the number of overviews that cite them. */
  top_domains: { domain: string; overviews: number }[];
}
