export const DEFAULT_BASE_URL = "https://countroom.org";

export const USER_AGENT = "countroom-mcp/0.1.2";

/**
 * Safety flags from Countroom's API contract (https://countroom.org/llms-api.txt)
 * indicating an opportunity row should not be acted on without manual verification.
 */
export const BLOCKING_FLAGS = [
  "stale",
  "transfer_blocked",
  "coin_mismatch",
  "index_gap",
  "verify_asset",
  "persistent_gap",
  "underlying_closed",
  "rfq",
] as const;

export type BlockingFlag = (typeof BLOCKING_FLAGS)[number];

const BLOCKING_FLAG_SET: ReadonlySet<string> = new Set<string>(BLOCKING_FLAGS);

const RETRYABLE_RATE_LIMIT_REASONS: ReadonlySet<string> = new Set([
  "key_rate",
  "key_history_rate",
]);

export type MarketType = "spot" | "perp" | "cfd";

export type OpportunityKind =
  | "spot-spot"
  | "spot-perp"
  | "perp-spot"
  | "perp-perp"
  | "spot-margin"
  | "perp-margin"
  | "cfd";

export type ErrorReason =
  | "key_in_query"
  | "signin"
  | "api_key"
  | "key_revoked"
  | "key_expired"
  | "api_subscription"
  | "key_scope"
  | "method"
  | "key_rate"
  | "key_history_rate"
  | "key_ip_limit"
  | "daily_quota"
  | "rotate_rate";

export interface StatusFeed {
  venue: string;
  market: MarketType;
  instruments: number;
}

export interface StatusResponse {
  now: number;
  state: "live" | "delayed" | "down";
  liveFeeds: number;
  feeds: StatusFeed[];
}

export interface VenueMarket {
  market: MarketType;
  instruments: number;
  live: boolean;
  /** Verified base taker fee fraction; strictly null when unverified (never 0). */
  takerFee: number | null;
  /** Verified base maker fee fraction; strictly null when unverified (never 0). */
  makerFee: number | null;
}

export interface VenueEntry {
  venue: string;
  markets: VenueMarket[];
}

export interface VenueCatalog {
  ts: number;
  count: number;
  feesCheckedAt?: string;
  venues: VenueEntry[];
}

export interface SizePoint {
  notional: number;
  entryPct: number | null;
  netPct: number | null;
  typicalNetPct?: number | null;
}

export interface PreviewLeg {
  venue: string;
  market: string;
}

export interface PreviewRow {
  ticket?: string;
  kind: string;
  buy: PreviewLeg;
  sell: PreviewLeg;
  entryPct: number;
  feesPct: number | null;
  netPct: number | null;
  topNotional: number;
  sizes?: SizePoint[];
  openedAt: number;
  typicalSpreadPct?: number | null;
}

export interface PreviewResponse {
  ts: number;
  total: number;
  rows: PreviewRow[];
}

export interface Leg {
  venue: string;
  market: MarketType;
  symbol: string;
  venueBase?: string;
  quote?: string;
  /** Exact venue decimal string. Parse with Decimal / fixed-point math. */
  price: string;
  /** Exact venue decimal string. Parse with Decimal / fixed-point math. */
  qty: string;
  /** Opposite BBO exact decimal string (empty if absent). */
  closePrice?: string;
  contractSize?: number;
  multiplier?: number;
  takerFee?: number;
  fundingRate?: number;
  fundingRateShort?: number;
  fundingIntervalH?: number;
  /** Unix milliseconds. */
  nextFunding?: number;
  volume24h?: number | null;
  /** Unix milliseconds. */
  updatedAt: number;
  mark?: string;
  /** Margin short leg hourly borrow fraction (exact decimal string). */
  borrowHourlyRate?: string;
  /** Margin short leg available pool in coins (exact decimal string). */
  borrowPool?: string;
  /** Margin short leg available borrow pool in USD when >= $100. */
  borrowAvailUsd?: number;
  openInterestUsd?: number;
  bandUsd?: number;
  maxOrderQty?: string;
  maxPositionNotional?: string;
  delistAt?: number;
  oiCapped?: boolean;
  priceFloor?: string;
  priceCeiling?: string;
  deposit?: "open" | "closed" | "unknown";
  withdraw?: "open" | "closed" | "unknown";
}

export interface CoinIdentity {
  verdict?: "same" | "different" | "unknown";
  by?: string;
  state?: string;
  coin?: string;
}

export interface Opportunity {
  id: string;
  kind: OpportunityKind;
  base: string;
  buy: Leg;
  sell: Leg;
  transferNetwork?: string;
  entryPct: number;
  exitPct?: number | null;
  feesPct?: number | null;
  netPct?: number | null;
  typicalSpreadPct?: number;
  typicalNetPct?: number;
  typicalReason?: "off" | "pending" | "stale" | "short" | "fees";
  fundingDayPct?: number | null;
  aprPct?: number;
  breakEvenH?: number;
  topNotional: number;
  bandNotional?: number;
  bandReason?: "no_depth" | "book_resync";
  sizes?: SizePoint[];
  sizesReason?: "depth_budget" | "book_resync" | "depth_mismatch";
  identity?: CoinIdentity;
  flags?: string[];
  /** Unix milliseconds. */
  openedAt: number;
}

export interface RowsResponse {
  ts: number;
  total: number;
  blocked?: number;
  thin?: number;
  rows: Opportunity[];
}

export interface Depth {
  venue: string;
  market: MarketType;
  symbol: string;
  /** Array of [price, qty] exact venue decimal strings. */
  bids: [string, string][];
  /** Array of [price, qty] exact venue decimal strings. */
  asks: [string, string][];
  /** Optional venue timestamp (Unix ms). */
  ts?: number;
  /** Collector receive time (Unix ms) — Depth objects do NOT carry updatedAt. */
  recvTs: number;
}

export interface BooksResponse {
  buy: Depth | null;
  sell: Depth | null;
}

export interface FundingStat {
  mean: number;
  median: number;
  hours: number;
  dayMean?: number;
  dayMedian?: number;
  dayHours?: number;
  hitUp?: number;
  hitDown?: number;
  settledN?: number;
  settledUp?: number;
  settledDown?: number;
}

export interface FundingStatsResponse {
  window?: string;
  hours?: number;
  to?: number;
  source?: string;
  settledSource?: string;
  hitRate8h?: number;
  rows?: Record<string, FundingStat>;
  [key: string]: unknown;
}

export interface InstrumentSearchHit {
  key: string;
  venue: string;
  market: MarketType;
  symbol: string;
  base: string;
  quote: string;
  class?: string;
  multiplier: number;
  rule?: boolean;
}

export interface InstrumentSearchResponse {
  items: InstrumentSearchHit[];
}

export interface RowsQuery {
  base?: string;
  venue?: string;
  market?: string;
  unusual?: number;
  limit?: number;
}

export interface FundingQuery {
  base?: string | readonly string[];
  spot?: "shared";
  since?: number;
}

export interface QuotesQuery {
  bases?: string | readonly string[];
  all?: boolean;
}

export type FundingStatsWindow = "1d" | "3d" | "7d" | "14d" | "30d";

export interface FundingStatsQuery {
  window?: FundingStatsWindow;
  days?: 1 | 3 | 7 | 14 | 30;
  venue?: string;
  base?: string;
}

export interface DepegsQuery {
  kind?: "spot" | "perp" | "chain";
  place?: string;
  asset?: string;
}

export interface InstrumentSearchQuery {
  q: string;
  venue?: string;
  market?: MarketType | (string & {});
  limit?: number;
}

export interface RequestResult<T> {
  data: T;
  status: number;
  fromCache: boolean;
  etag?: string;
}

export interface CountroomApiErrorInit {
  status: number;
  message: string;
  endpoint: string;
  reason?: string;
  retryAfterSeconds?: number;
  isJson: boolean;
}

export class CountroomApiError extends Error {
  readonly status: number;
  readonly reason?: string;
  readonly retryAfterSeconds?: number;
  readonly isJson: boolean;
  readonly endpoint: string;

  constructor(init: CountroomApiErrorInit) {
    super(init.message);
    this.name = "CountroomApiError";
    this.status = init.status;
    this.reason = init.reason;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.isJson = init.isJson;
    this.endpoint = init.endpoint;
  }
}

export interface CountroomClientOptions {
  /** Optional read-only API key (cr_live_...). Defaults to process.env.COUNTROOM_API_KEY. */
  apiKey?: string;
  /** Optional base URL override. Defaults to process.env.COUNTROOM_BASE_URL or https://countroom.org. */
  baseUrl?: string;
  /** Custom fetch implementation (useful for unit tests). */
  fetch?: typeof globalThis.fetch;
  /** Maximum retries on 429 key_rate / key_history_rate. Default: 2. */
  maxRateLimitRetries?: number;
  /** Maximum ETag cache entries held in memory. Default: 256. */
  maxCacheEntries?: number;
  /** Per-request timeout in milliseconds. Default: 15000. */
  timeoutMs?: number;
  /** Custom sleep implementation (useful for unit tests). */
  sleep?: (ms: number) => Promise<void>;
}

interface CacheEntry {
  etag: string;
  data: unknown;
}

/**
 * Returns true when an Opportunity row has neither blocking safety flags nor a
 * confirmed coin-identity mismatch (`identity.verdict === "different"`).
 */
export function isCleanOpportunity(
  row: Pick<Opportunity, "flags" | "identity"> | null | undefined,
): boolean {
  if (!row || typeof row !== "object") {
    return false;
  }
  if (row.identity?.verdict === "different") {
    return false;
  }
  if (Array.isArray(row.flags)) {
    for (const flag of row.flags) {
      if (BLOCKING_FLAG_SET.has(flag)) {
        return false;
      }
    }
  }
  return true;
}

function isJsonContentType(headerValue: string | null): boolean {
  if (!headerValue) {
    return false;
  }
  const mediaType = headerValue.split(";")[0]?.trim().toLowerCase() ?? "";
  return mediaType === "application/json" || mediaType.endsWith("+json");
}

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (trimmed === "") {
    return undefined;
  }
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return numeric;
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    const deltaSeconds = (parsedDate - Date.now()) / 1000;
    return deltaSeconds > 0 ? deltaSeconds : 0;
  }
  return undefined;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function normalizeBaseUrl(raw?: string): string {
  const candidate = (raw ?? "").trim() || DEFAULT_BASE_URL;
  return candidate.replace(/\/+$/, "");
}

function clampInteger(value: number, min: number, max: number): number {
  const truncated = Math.trunc(value);
  if (truncated < min) {
    return min;
  }
  if (truncated > max) {
    return max;
  }
  return truncated;
}

function normalizeUpper(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.toUpperCase() : undefined;
}

function normalizeLower(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed.toLowerCase() : undefined;
}

function normalizeRowsMarket(value?: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  const firstColon = trimmed.indexOf(":");
  if (firstColon > 0) {
    const secondColon = trimmed.indexOf(":", firstColon + 1);
    if (secondColon > firstColon + 1) {
      const venue = trimmed.slice(0, firstColon).trim().toLowerCase();
      const market = trimmed.slice(firstColon + 1, secondColon).trim().toLowerCase();
      const symbol = trimmed.slice(secondColon + 1).trim();
      return `${venue}:${market}:${symbol}`;
    }
  }
  return trimmed.toLowerCase();
}

function normalizeUpperCsv(
  value?: string | readonly string[],
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const rawParts =
    typeof value === "string"
      ? value.split(",")
      : value.flatMap((item) => String(item).split(","));
  const cleaned = rawParts
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean);
  return cleaned.length > 0 ? cleaned.join(",") : undefined;
}

export class CountroomClient {
  readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly maxRateLimitRetries: number;
  private readonly maxCacheEntries: number;
  private readonly timeoutMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly etagCache = new Map<string, CacheEntry>();

  constructor(options: CountroomClientOptions = {}) {
    const rawKey =
      options.apiKey !== undefined ? options.apiKey : process.env.COUNTROOM_API_KEY;
    const trimmedKey = rawKey?.trim();
    this.apiKey = trimmedKey ? trimmedKey : undefined;

    const rawBase =
      options.baseUrl !== undefined ? options.baseUrl : process.env.COUNTROOM_BASE_URL;
    this.baseUrl = normalizeBaseUrl(rawBase);

    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.maxRateLimitRetries = Math.max(0, options.maxRateLimitRetries ?? 2);
    this.maxCacheEntries = Math.max(1, options.maxCacheEntries ?? 256);
    this.timeoutMs = Math.max(100, options.timeoutMs ?? 15_000);
    this.sleepFn = options.sleep ?? defaultSleep;
  }

  hasApiKey(): boolean {
    return this.apiKey !== undefined;
  }

  clearCache(): void {
    this.etagCache.clear();
  }

  /**
   * Executes a read-only GET request against Countroom with:
   * - Optional `Authorization: Bearer <key>` header (never placed in URL query params)
   * - In-memory `ETag` / `If-None-Match` cache returning cached data on `304 Not Modified`
   * - Safe `Content-Type` validation before JSON parsing (`text/plain` 4xx/5xx handled cleanly)
   * - Bounded retries on 429 `key_rate` / `key_history_rate` using `Retry-After`
   * - Immediate structured errors on `daily_quota`, `key_ip_limit`, `key_revoked`, `key_scope`, etc.
   */
  async request<T>(
    path: string,
    query?: Record<string, string | number | undefined>,
  ): Promise<RequestResult<T>> {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const searchParams = new URLSearchParams();
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && String(value).trim() !== "") {
          searchParams.set(key, String(value));
        }
      }
    }
    const qs = searchParams.toString();
    const endpoint = qs ? `${normalizedPath}?${qs}` : normalizedPath;
    const url = `${this.baseUrl}${endpoint}`;

    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      };
      if (this.apiKey) {
        headers.Authorization = `Bearer ${this.apiKey}`;
      }
      const cached = this.etagCache.get(url);
      if (cached) {
        headers["If-None-Match"] = cached.etag;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: "GET",
          headers,
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        const message =
          err instanceof Error && err.name === "AbortError"
            ? `Request to ${endpoint} timed out after ${this.timeoutMs}ms`
            : `Network error calling ${endpoint}: ${err instanceof Error ? err.message : String(err)}`;
        throw new CountroomApiError({
          status: 0,
          message,
          endpoint,
          isJson: false,
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.status === 304) {
        if (cached) {
          // Refresh insertion order for LRU eviction.
          this.etagCache.delete(url);
          this.etagCache.set(url, cached);
          return {
            data: cached.data as T,
            status: 304,
            fromCache: true,
            etag: cached.etag,
          };
        }
        throw new CountroomApiError({
          status: 304,
          message: `Received 304 Not Modified for ${endpoint} without a cached response`,
          endpoint,
          isJson: false,
        });
      }

      const contentType = response.headers.get("content-type");
      const jsonResponse = isJsonContentType(contentType);

      if (!response.ok) {
        const retryAfterSeconds = parseRetryAfterSeconds(
          response.headers.get("retry-after"),
        );

        let message = response.statusText || `HTTP ${response.status}`;
        let reason: string | undefined;
        let parsedAsJson = false;

        if (jsonResponse) {
          try {
            const parsed = (await response.json()) as {
              error?: unknown;
              reason?: unknown;
            };
            parsedAsJson = true;
            if (typeof parsed?.error === "string" && parsed.error.trim() !== "") {
              message = parsed.error.trim();
            }
            if (typeof parsed?.reason === "string" && parsed.reason.trim() !== "") {
              reason = parsed.reason.trim();
            }
          } catch {
            // Fall back to statusText if a server declared JSON with an unreadable body.
            parsedAsJson = false;
          }
        } else {
          try {
            const text = (await response.text()).trim();
            if (text !== "") {
              message = text;
            }
          } catch {
            // Keep statusText fallback.
          }
        }

        if (
          response.status === 429 &&
          reason !== undefined &&
          RETRYABLE_RATE_LIMIT_REASONS.has(reason) &&
          attempt < this.maxRateLimitRetries
        ) {
          const waitSec = Math.min(Math.max(retryAfterSeconds ?? 1, 0.1), 10);
          await this.sleepFn(Math.round(waitSec * 1000));
          continue;
        }

        throw new CountroomApiError({
          status: response.status,
          message,
          endpoint,
          reason,
          retryAfterSeconds,
          isJson: parsedAsJson,
        });
      }

      if (!jsonResponse) {
        const text = (await response.text()).trim().slice(0, 200);
        throw new CountroomApiError({
          status: response.status,
          message: `Expected JSON response from ${endpoint}, got ${contentType ?? "unknown Content-Type"}${text ? `: ${text}` : ""}`,
          endpoint,
          isJson: false,
        });
      }

      let data: T;
      try {
        data = (await response.json()) as T;
      } catch (err) {
        throw new CountroomApiError({
          status: response.status,
          message: `Invalid JSON body from ${endpoint}: ${err instanceof Error ? err.message : String(err)}`,
          endpoint,
          isJson: false,
        });
      }

      const etag = response.headers.get("etag")?.trim();
      if (etag) {
        this.putCache(url, { etag, data });
      }

      return {
        data,
        status: response.status,
        fromCache: false,
        etag,
      };
    }
  }

  private putCache(url: string, entry: CacheEntry): void {
    if (this.etagCache.has(url)) {
      this.etagCache.delete(url);
    } else if (this.etagCache.size >= this.maxCacheEntries) {
      const oldestKey = this.etagCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.etagCache.delete(oldestKey);
      }
    }
    this.etagCache.set(url, entry);
  }

  getStatus(): Promise<RequestResult<StatusResponse>> {
    return this.request<StatusResponse>("/api/v1/status");
  }

  getVenues(): Promise<RequestResult<VenueCatalog>> {
    return this.request<VenueCatalog>("/api/v1/venues");
  }

  getPreviewSpreads(): Promise<RequestResult<PreviewResponse>> {
    return this.request<PreviewResponse>("/api/v1/preview");
  }

  getRows(params: RowsQuery): Promise<RequestResult<RowsResponse>> {
    const query: Record<string, string | number | undefined> = {
      base: normalizeUpper(params.base),
      venue: normalizeLower(params.venue),
      market: normalizeRowsMarket(params.market),
      unusual:
        params.unusual !== undefined
          ? clampInteger(params.unusual, 1, 500)
          : undefined,
      limit:
        params.limit !== undefined
          ? clampInteger(params.limit, 1, 500)
          : undefined,
    };
    return this.request<RowsResponse>("/api/v1/rows", query);
  }

  getOpportunities(base: string): Promise<RequestResult<RowsResponse>> {
    return this.request<RowsResponse>("/api/v1/opportunities", {
      base: normalizeUpper(base),
    });
  }

  getFunding(params: FundingQuery = {}): Promise<RequestResult<unknown>> {
    return this.request<unknown>("/api/v1/funding", {
      base: normalizeUpperCsv(params.base),
      spot: normalizeLower(params.spot),
      since: params.since !== undefined ? Math.trunc(params.since) : undefined,
    });
  }

  getQuotes(
    params: QuotesQuery | string | readonly string[] = {},
  ): Promise<RequestResult<unknown>> {
    if (typeof params === "string" || Array.isArray(params)) {
      return this.request<unknown>("/api/v1/quotes", {
        bases: normalizeUpperCsv(params),
      });
    }
    const q = params as QuotesQuery;
    return this.request<unknown>("/api/v1/quotes", {
      bases: normalizeUpperCsv(q.bases),
      all: q.all ? "1" : undefined,
    });
  }

  getFundingStats(
    params: FundingStatsQuery = {},
  ): Promise<RequestResult<FundingStatsResponse>> {
    const query: Record<string, string | number | undefined> = {};
    if (params.window) {
      query.window = normalizeLower(params.window);
    } else if (params.days !== undefined) {
      query.window = `${params.days}d`;
    } else {
      query.window = "7d";
    }
    if (params.venue !== undefined) {
      query.venue = normalizeLower(params.venue);
    }
    if (params.base !== undefined) {
      query.base = normalizeUpper(params.base);
    }
    return this.request<FundingStatsResponse>("/api/v1/funding/stats", query);
  }

  getBooks(buy: string, sell: string): Promise<RequestResult<BooksResponse>> {
    return this.request<BooksResponse>("/api/v1/books", {
      buy: buy.trim(),
      sell: sell.trim(),
    });
  }

  getNetworks(asset: string): Promise<RequestResult<unknown>> {
    return this.request<unknown>("/api/v1/networks", {
      asset: normalizeUpper(asset),
    });
  }

  getNetworksSummary(): Promise<RequestResult<unknown>> {
    return this.request<unknown>("/api/v1/networks/summary");
  }

  getBorrow(asset: string, venue?: string): Promise<RequestResult<unknown>> {
    return this.request<unknown>("/api/v1/borrow", {
      asset: normalizeUpper(asset),
      venue: normalizeLower(venue),
    });
  }

  getBorrowSummary(): Promise<RequestResult<unknown>> {
    return this.request<unknown>("/api/v1/borrow/summary");
  }

  getDepegs(params: DepegsQuery = {}): Promise<RequestResult<unknown>> {
    return this.request<unknown>("/api/v1/depegs", {
      kind: normalizeLower(params.kind),
      place: params.place?.trim(),
      asset: params.asset?.trim(),
    });
  }

  searchInstruments(
    params: InstrumentSearchQuery,
  ): Promise<RequestResult<InstrumentSearchResponse>> {
    return this.request<InstrumentSearchResponse>("/api/v1/instruments/search", {
      q: params.q.trim(),
      venue: normalizeLower(params.venue),
      market: normalizeLower(params.market),
      limit:
        params.limit !== undefined
          ? clampInteger(params.limit, 1, 100)
          : undefined,
    });
  }
}
