import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  BLOCKING_FLAGS,
  CountroomApiError,
  CountroomClient,
  isCleanOpportunity,
  type FundingStat,
  type FundingStatsResponse,
  type InstrumentSearchResponse,
  type MarketType,
  type RowsResponse,
  type VenueCatalog,
} from "./client.js";

export const SERVER_NAME = "@countroom/mcp-server";
export const SERVER_VERSION = "0.1.2";
export const API_SPEC_RESOURCE_URI = "countroom://api-spec";

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const FREE_PUBLIC_TOOLS = [
  {
    name: "countroom_get_status",
    endpoint: "GET /api/v1/status",
    description: "Live feed health, active feed counts, and server clock across 59 venues.",
  },
  {
    name: "countroom_get_venues",
    endpoint: "GET /api/v1/venues",
    description:
      "Connected venue catalog, active markets, liveness, and verified default maker/taker fees (null when unverified).",
  },
  {
    name: "countroom_get_preview_spreads",
    endpoint: "GET /api/v1/preview",
    description:
      "Live 9-row masked top spreads preview (real venues, markets, net/fees, sizes, and openedAt).",
  },
] as const;

const DEFAULT_LIST_LIMIT = 50;

const API_SPEC_MARKDOWN = `# Countroom Market Data & Arbitrage API — Agent Reference

- **Hosted Remote MCP (zero-install Streamable HTTP, OAuth 2.1 + PKCE):** https://countroom.org/mcp
- **MCP Server Card (public unauthenticated catalog):** https://countroom.org/.well-known/mcp/server-card.json
- **OAuth 2.1 Metadata:** https://countroom.org/.well-known/oauth-protected-resource · https://countroom.org/.well-known/oauth-authorization-server
- **LLM Integration Guide (canonical):** https://countroom.org/llms-api.txt
- **OpenAPI 3.1 Schema:** https://countroom.org/openapi.json
- **API Access & Keys ($100/mo):** https://countroom.org/api
- **Connected Apps & Keys:** https://countroom.org/account?tab=api
- **REST Base URL:** https://countroom.org
- **WebSocket Stream:** wss://countroom.org/api/v2/ws

## Access Tiers
- **Hosted Remote MCP (\`https://countroom.org/mcp\`):** Supports zero-key **OAuth 2.1 + PKCE (S256) + Dynamic Client Registration** (\`scope: mcp:read\`) for Claude Code, Codex, Antigravity, Cursor, Claude.ai / Desktop, ChatGPT, and VS Code, plus optional \`Authorization: Bearer cr_live_...\` for headless/CI scripts. Requires an active **API Access ($100/mo)** subscription; public tool metadata is served unauthenticated at \`/.well-known/mcp/server-card.json\` and \`/.well-known/mcp.json\`.
- **Local stdio MCP (\`@countroom/mcp-server\`) Free Public Mode (no API key required):** \`/api/v1/status\`, \`/api/v1/venues\`, \`/api/v1/preview\`.
- **Full Market Data (requires \`COUNTROOM_API_KEY=cr_live_...\`):** spreads (\`/api/v1/rows\`, \`/api/v1/opportunities?base=\`), funding (\`/api/v1/funding\`, \`/api/v1/funding/stats\`), L2 order books (\`/api/v1/books\`), transfer networks (\`/api/v1/networks\`), margin borrow (\`/api/v1/borrow\`), depegs (\`/api/v1/depegs\`), and instrument search (\`/api/v1/instruments/search\`).
- Countroom is strictly **read-only** — no trading endpoints exist and no exchange keys are ever accepted.

## Hard Data Invariants
1. **Exact decimal strings:** \`price\`, \`qty\`, \`closePrice\`, \`mark\`, \`borrowHourlyRate\`, \`borrowPool\`, L2 \`bids\`/\`asks\` tuples \`[price, qty]\`, and withdraw fees are exact venue decimal strings. Use decimal / fixed-point math — never float64.
2. **Strict null provenance:** Unknown fees (\`takerFee\`, \`makerFee\`), exit spreads, funding, volume, or unwatched L2 books serialize as \`null\`. Never coerce \`null\` to \`0\`.
3. **Safety flags & coin identity:** Always inspect \`row.flags\` and \`row.identity?.verdict\`. Blocking flags: ${BLOCKING_FLAGS.join(", ")}. Treat \`identity.verdict === "different"\` as a hard mismatch.
4. **Timestamps:** Most JSON timestamps (\`ts\`, \`openedAt\`, \`updatedAt\`, \`recvTs\`, \`nextFunding\`) are Unix **milliseconds**. History query params (\`from\`, \`to\`) and chart series \`t\` are Unix **seconds**.
5. **L2 books:** \`/api/v1/books\` \`Depth\` objects carry \`recvTs\` (ms) and optional \`ts\` (ms) — there is no \`updatedAt\` field. First request for an unwatched pair may return \`null\` while the per-key watch pool (5 concurrent pairs / 10 instruments, 60s TTL) subscribes.

## Quotas & Caching
- Live REST bucket: 5 req/s (burst 15) -> 429 \`key_rate\` + \`Retry-After\`.
- History REST bucket (\`/api/v1/funding/stats\`, charts, funding history): 1 req/s (burst 3) -> 429 \`key_history_rate\`.
- Daily transfer cap: 8 GiB/UTC day (HTTP + WS) -> 429 \`daily_quota\`.
- Sliding IP window: max 3 distinct IPv4 /32 or IPv6 /64 subnets per 30 minutes -> 429 \`key_ip_limit\`.
- ETag / \`If-None-Match\` caching is automatically handled by this MCP server to save daily transfer quota.
`;

function jsonToolResult(payload: unknown, isError = false): CallToolResult {
  return {
    isError,
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function missingApiKeyResult(toolName: string): CallToolResult {
  return jsonToolResult(
    {
      authRequired: true,
      tool: toolName,
      message:
        "This tool requires a Countroom API key (COUNTROOM_API_KEY=cr_live_...). " +
        "Subscribe to API Access ($100/mo) at https://countroom.org/api and set COUNTROOM_API_KEY in your MCP server environment.",
      apiAccessUrl: "https://countroom.org/api",
      pricing: "$100/mo API Access (read-only)",
      envVar: "COUNTROOM_API_KEY",
      docsUrl: "https://countroom.org/llms-api.txt",
      freeToolsAvailableWithoutKey: FREE_PUBLIC_TOOLS,
    },
    false,
  );
}

function formatErrorResult(err: unknown): CallToolResult {
  if (err instanceof CountroomApiError) {
    return jsonToolResult(
      {
        error: err.message,
        status: err.status,
        reason: err.reason ?? null,
        retryAfterSeconds: err.retryAfterSeconds ?? null,
        endpoint: err.endpoint,
        docs: "https://countroom.org/llms-api.txt",
      },
      true,
    );
  }
  const message = err instanceof Error ? err.message : String(err);
  return jsonToolResult(
    {
      error: message,
      docs: "https://countroom.org/llms-api.txt",
    },
    true,
  );
}

async function runTool(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    return formatErrorResult(err);
  }
}

function filterVenuesCatalog(
  catalog: VenueCatalog,
  filters: { venue?: string; market?: MarketType; liveOnly?: boolean },
): VenueCatalog {
  const venueQuery = filters.venue?.trim().toLowerCase();
  const marketFilter = filters.market;
  const liveOnly = filters.liveOnly === true;

  if (!venueQuery && !marketFilter && !liveOnly) {
    return catalog;
  }

  const filteredVenues = [];
  for (const entry of catalog.venues) {
    if (venueQuery && !entry.venue.toLowerCase().includes(venueQuery)) {
      continue;
    }
    const matchingMarkets = entry.markets.filter((m) => {
      if (marketFilter && m.market !== marketFilter) {
        return false;
      }
      if (liveOnly && !m.live) {
        return false;
      }
      return true;
    });
    if (matchingMarkets.length === 0) {
      continue;
    }
    filteredVenues.push({
      venue: entry.venue,
      // Explicitly preserve takerFee and makerFee as number | null (never coerce null to 0).
      markets: matchingMarkets.map((m) => ({
        market: m.market,
        instruments: m.instruments,
        live: m.live,
        takerFee: m.takerFee,
        makerFee: m.makerFee,
      })),
    });
  }

  const result: VenueCatalog = {
    ts: catalog.ts,
    count: filteredVenues.length,
    venues: filteredVenues,
  };
  if (catalog.feesCheckedAt !== undefined) {
    result.feesCheckedAt = catalog.feesCheckedAt;
  }
  return result;
}

function applyCleanOnlyAndLimit(
  response: RowsResponse,
  options: { cleanOnly?: boolean; limit?: number },
): RowsResponse & {
  cleanOnly?: boolean;
  filteredOut?: number;
  totalRows?: number;
  truncated?: boolean;
} {
  const rows = Array.isArray(response.rows) ? response.rows : [];
  let selected = rows;
  let filteredOut: number | undefined;

  if (options.cleanOnly) {
    selected = rows.filter((row) => isCleanOpportunity(row));
    filteredOut = rows.length - selected.length;
  }

  let totalRows: number | undefined;
  let truncated: boolean | undefined;
  if (options.limit !== undefined && selected.length > options.limit) {
    totalRows = selected.length;
    truncated = true;
    selected = selected.slice(0, options.limit);
  }

  return {
    ...response,
    rows: selected,
    ...(options.cleanOnly ? { cleanOnly: true, filteredOut } : {}),
    ...(truncated ? { totalRows, truncated } : {}),
  };
}

function capFundingUnfiltered(data: unknown, limit: number): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return data;
  }
  const obj = data as Record<string, unknown>;
  if (!Array.isArray(obj.rows) || obj.rows.length <= limit) {
    return data;
  }
  const out: Record<string, unknown> = {
    ...obj,
    rows: obj.rows.slice(0, limit),
    totalRows: obj.rows.length,
    truncated: true,
    hint: "Pass base='BTC,ETH' to fetch full funding rows for specific assets without truncation.",
  };
  delete out.spot;
  return out;
}

function capLargeSummaryObject(data: unknown, hint: string): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return data;
  }
  const obj = data as Record<string, unknown>;
  for (const field of ["assets", "venues", "rows"] as const) {
    const val = obj[field];
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const entries = Object.entries(val as Record<string, unknown>);
      if (entries.length > DEFAULT_LIST_LIMIT) {
        entries.sort(([a], [b]) => a.localeCompare(b));
        const kept = Object.fromEntries(entries.slice(0, DEFAULT_LIST_LIMIT));
        return {
          ...obj,
          [field]: kept,
          totalEntries: entries.length,
          truncated: true,
          hint,
        };
      }
    }
  }
  return data;
}

const COMMON_QUOTE_SUFFIXES = [
  "USDT",
  "USDC",
  "USDTM",
  "USD",
  "PERP",
  "BUSD",
  "FDUSD",
  "USDE",
  "BTC",
  "ETH",
];

function symbolMatchesBase(symbol: string, rawBase: string): boolean {
  const base = rawBase.trim().toUpperCase();
  if (!base) {
    return true;
  }
  const upper = symbol.trim().toUpperCase();
  const stripped = upper.replace(/^(?:1000000|100000|10000|1000)/, "");
  for (const candidate of [upper, stripped]) {
    if (candidate === base) {
      return true;
    }
    if (
      candidate.startsWith(`${base}-`) ||
      candidate.startsWith(`${base}_`) ||
      candidate.startsWith(`${base}/`)
    ) {
      return true;
    }
    if (candidate.startsWith(base)) {
      const rest = candidate.slice(base.length);
      if (COMMON_QUOTE_SUFFIXES.includes(rest)) {
        return true;
      }
    }
  }
  return false;
}

function filterFundingStats(
  data: FundingStatsResponse,
  filters: { venue?: string; base?: string; limit?: number },
): FundingStatsResponse {
  const venueFilter = filters.venue?.trim().toLowerCase();
  const baseFilter = filters.base?.trim().toUpperCase();
  if (!data.rows || typeof data.rows !== "object") {
    return data;
  }

  const allEntries = Object.entries(data.rows);
  const totalCount = allEntries.length;
  const matchedKeys: string[] = [];

  for (const [key] of allEntries) {
    const parts = key.split(":");
    const keyVenue = parts[0]?.toLowerCase() ?? "";
    const keySymbol = parts.length >= 3 ? parts.slice(2).join(":") : (parts[1] ?? key);

    if (venueFilter && keyVenue !== venueFilter) {
      continue;
    }
    if (baseFilter && !symbolMatchesBase(keySymbol, baseFilter)) {
      continue;
    }
    matchedKeys.push(key);
  }

  matchedKeys.sort();
  const matchedCount = matchedKeys.length;
  const capRows = filters.limit ?? DEFAULT_LIST_LIMIT;
  const shouldCap =
    filters.limit !== undefined ||
    (!venueFilter && !baseFilter && matchedKeys.length > capRows);

  let truncated = false;
  let keptKeys = matchedKeys;
  if (shouldCap && matchedKeys.length > capRows) {
    keptKeys = matchedKeys.slice(0, capRows);
    truncated = true;
  }

  const filteredRows: Record<string, FundingStat> = {};
  for (const key of keptKeys) {
    const stat = data.rows[key];
    if (stat !== undefined) {
      filteredRows[key] = stat;
    }
  }

  return {
    ...data,
    rows: filteredRows,
    matchedCount,
    totalCount,
    ...(truncated
      ? {
          truncated: true,
          hint: "Pass base='BTC' and/or venue='binance' to filter funding stats without truncation.",
        }
      : {}),
  };
}

const BORROW_SUMMARY_HINT =
  "Pass asset='BTC' (or another ticker) for full spot-margin hourly borrow rates and pools.";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function filterBorrowByVenue(data: unknown, venue?: string): unknown {
  if (!isPlainRecord(data)) {
    return data;
  }
  const target = venue?.trim().toLowerCase();
  if (!target) {
    return isPlainRecord(data.assets)
      ? capLargeSummaryObject(data, BORROW_SUMMARY_HINT)
      : data;
  }

  let matchedStructure = false;
  const out: Record<string, unknown> = { ...data };

  if (Array.isArray(data.venues)) {
    matchedStructure = true;
    out.venues = data.venues.filter((item) => {
      if (typeof item === "string") {
        return item.toLowerCase() === target;
      }
      if (item && typeof item === "object" && "venue" in item) {
        return String((item as { venue: unknown }).venue).toLowerCase() === target;
      }
      return false;
    });
  } else if (isPlainRecord(data.venues)) {
    matchedStructure = true;
    const filteredVenues: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data.venues)) {
      if (k.toLowerCase() === target) {
        filteredVenues[k] = v;
      }
    }
    out.venues = filteredVenues;
  }

  if (isPlainRecord(data.assets)) {
    matchedStructure = true;
    const filteredAssets: Record<string, Record<string, unknown>> = {};
    for (const [coin, perVenue] of Object.entries(data.assets)) {
      if (isPlainRecord(perVenue)) {
        const matchedVenues: Record<string, unknown> = {};
        for (const [vKey, brief] of Object.entries(perVenue)) {
          if (vKey.toLowerCase() === target) {
            matchedVenues[vKey] = brief;
          }
        }
        if (Object.keys(matchedVenues).length > 0) {
          filteredAssets[coin] = matchedVenues;
        }
      }
    }
    out.assets = filteredAssets;
  }

  if (Array.isArray(data.rows)) {
    matchedStructure = true;
    out.rows = data.rows.filter((row) => {
      if (row && typeof row === "object" && "venue" in row) {
        return String((row as { venue: unknown }).venue).toLowerCase() === target;
      }
      return false;
    });
  }

  if (!matchedStructure) {
    return data;
  }

  return isPlainRecord(out.assets)
    ? capLargeSummaryObject(out, BORROW_SUMMARY_HINT)
    : out;
}

const MAX_INSTRUMENT_SEARCH_WORDS = 8;
const MAX_INSTRUMENT_SEARCH_BYTES = 128;

function buildInstrumentSearchQuery(
  rawQuery: string,
  venue?: string,
  market?: MarketType,
): string {
  let query = rawQuery.trim();
  const normVenue = venue?.trim().toLowerCase();
  const normMarket = market?.trim().toLowerCase();

  for (const extra of [normVenue, normMarket]) {
    if (!extra || /\s/.test(extra)) {
      continue;
    }
    const words = query.split(/\s+/).filter(Boolean);
    if (words.some((w) => w.toLowerCase() === extra)) {
      continue;
    }
    const distinctWords = new Set(words.map((w) => w.toUpperCase()));
    const candidate = `${query} ${extra}`;
    if (
      distinctWords.size < MAX_INSTRUMENT_SEARCH_WORDS &&
      Buffer.byteLength(candidate, "utf8") <= MAX_INSTRUMENT_SEARCH_BYTES
    ) {
      query = candidate;
    }
  }

  return query;
}

function filterInstrumentsResponse(
  data: InstrumentSearchResponse,
  filters: { venue?: string; market?: MarketType; limit?: number },
): InstrumentSearchResponse {
  const venueFilter = filters.venue?.trim().toLowerCase();
  const marketFilter = filters.market;
  const items = Array.isArray(data.items) ? data.items : [];

  let filtered = items;
  if (venueFilter || marketFilter) {
    filtered = items.filter((item) => {
      if (venueFilter && item.venue.toLowerCase() !== venueFilter) {
        return false;
      }
      if (marketFilter && item.market !== marketFilter) {
        return false;
      }
      return true;
    });
  }
  if (filters.limit !== undefined && filtered.length > filters.limit) {
    filtered = filtered.slice(0, filters.limit);
  }
  return { items: filtered };
}

/**
 * Creates a Countroom MCP server registering all 12 read-only market data tools
 * (3 public zero-key tools + 9 API-key tools) and the `countroom://api-spec` resource.
 */
export function createCountroomMcpServer(client: CountroomClient): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  // ---------------------------------------------------------------------------
  // MCP Resource: countroom://api-spec
  // ---------------------------------------------------------------------------
  server.registerResource(
    "countroom-api-spec",
    API_SPEC_RESOURCE_URI,
    {
      title: "Countroom API Integration Specification",
      description:
        "Machine-readable pointers to https://countroom.org/llms-api.txt and https://countroom.org/openapi.json plus Countroom hard data invariants.",
      mimeType: "text/markdown",
    },
    async () => ({
      contents: [
        {
          uri: API_SPEC_RESOURCE_URI,
          mimeType: "text/markdown",
          text: API_SPEC_MARKDOWN,
        },
      ],
    }),
  );

  // ---------------------------------------------------------------------------
  // 1. PUBLIC: countroom_get_status (GET /api/v1/status)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_status",
    {
      title: "Get Feed Status",
      description:
        "Get live feed health, server clock (Unix ms), and active venue/market instrument counts across 59 CEX, DEX, and RWA venues. Public endpoint — works with zero API key.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () =>
      runTool(async () => {
        const res = await client.getStatus();
        return jsonToolResult({
          ...res.data,
          _cache: { status: res.status, fromCache: res.fromCache },
        });
      }),
  );

  // ---------------------------------------------------------------------------
  // 2. PUBLIC: countroom_get_venues (GET /api/v1/venues)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_venues",
    {
      title: "Get Connected Venues & Verified Fees",
      description:
        "List connected Countroom venues, active market types (spot, perp, cfd), instrument counts, boolean liveness, and verified default maker/taker fees. Preserves strict null for unverified fees (never 0). Public endpoint — works with zero API key.",
      inputSchema: {
        venue: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Optional venue ID filter (case-insensitive substring, e.g. 'binance', 'hyperliquid')."),
        market: z
          .enum(["spot", "perp", "cfd"])
          .optional()
          .describe("Optional market type filter ('spot', 'perp', or 'cfd')."),
        liveOnly: z
          .boolean()
          .optional()
          .describe("When true, include only markets with live === true and omit venues with no matching live markets."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ venue, market, liveOnly }) =>
      runTool(async () => {
        const res = await client.getVenues();
        const filtered = filterVenuesCatalog(res.data, { venue, market, liveOnly });
        return jsonToolResult({
          ...filtered,
          _cache: { status: res.status, fromCache: res.fromCache },
        });
      }),
  );

  // ---------------------------------------------------------------------------
  // 3. PUBLIC: countroom_get_preview_spreads (GET /api/v1/preview)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_preview_spreads",
    {
      title: "Get Live Masked Spreads Preview",
      description:
        "Fetch up to 9 live masked top arbitrage spreads (real venues, markets, entryPct, feesPct, netPct, topNotional, sizes, and openedAt; tickers/symbols/prices are intentionally masked). Public endpoint — works with zero API key.",
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () =>
      runTool(async () => {
        const res = await client.getPreviewSpreads();
        return jsonToolResult({
          ...res.data,
          _cache: { status: res.status, fromCache: res.fromCache },
        });
      }),
  );

  // ---------------------------------------------------------------------------
  // 4. PRIVATE: countroom_get_spreads (GET /api/v1/rows)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_spreads",
    {
      title: "Get Live Arbitrage Spreads",
      description:
        "Query filtered live arbitrage opportunities across 59 venues via GET /api/v1/rows. Provide one selector: base, venue, market (<venue>:<market>:<symbol>), or unusual (1..500). Exact decimal strings and strict nulls are preserved. Set cleanOnly=true to filter out blocking flags and confirmed coin mismatches. Requires COUNTROOM_API_KEY.",
      inputSchema: {
        base: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Canonical asset ticker (e.g. 'BTC', 'ETH', 'SOL')."),
        venue: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Venue ID (returns best 50 spreads + 20 per market kind)."),
        market: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Instrument key <venue>:<market>:<symbol> on either leg."),
        unusual: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Return widest clean routes (1..500)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Maximum rows returned (clamped <= 500 for API keys)."),
        cleanOnly: z
          .boolean()
          .optional()
          .describe(
            `When true, strips rows carrying any blocking flag (${BLOCKING_FLAGS.join(", ")}) or identity.verdict === "different".`,
          ),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ base, venue, market, unusual, limit, cleanOnly }) => {
      if (!client.hasApiKey()) {
        return missingApiKeyResult("countroom_get_spreads");
      }
      if (!base && !venue && !market && unusual === undefined) {
        return jsonToolResult(
          {
            error: "Provide at least one selector: base, venue, market, or unusual.",
            endpoint: "/api/v1/rows",
          },
          true,
        );
      }
      return runTool(async () => {
        const res = await client.getRows({ base, venue, market, unusual, limit });
        return jsonToolResult(applyCleanOnlyAndLimit(res.data, { cleanOnly, limit }));
      });
    },
  );

  // ---------------------------------------------------------------------------
  // 5. PRIVATE: countroom_get_opportunities (GET /api/v1/opportunities?base=)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_opportunities",
    {
      title: "Get All Opportunities for an Asset",
      description:
        "Fetch every live Opportunity row for one canonical base asset via GET /api/v1/opportunities?base=<ASSET> (ETag / 304 cached). Exact decimal strings and strict nulls are preserved. Requires COUNTROOM_API_KEY.",
      inputSchema: {
        base: z
          .string()
          .trim()
          .min(1)
          .describe("Canonical base ticker (required, e.g. 'BTC', 'ETH', 'SOL')."),
        cleanOnly: z
          .boolean()
          .optional()
          .describe(
            `When true, strips rows carrying any blocking flag (${BLOCKING_FLAGS.join(", ")}) or identity.verdict === "different".`,
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Optional maximum rows returned (1..500)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ base, cleanOnly, limit }) => {
      if (!client.hasApiKey()) {
        return missingApiKeyResult("countroom_get_opportunities");
      }
      return runTool(async () => {
        const res = await client.getOpportunities(base);
        return jsonToolResult({
          ...applyCleanOnlyAndLimit(res.data, { cleanOnly, limit }),
          _cache: { status: res.status, fromCache: res.fromCache },
        });
      });
    },
  );

  // ---------------------------------------------------------------------------
  // 6. PRIVATE: countroom_get_funding (GET /api/v1/funding)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_funding",
    {
      title: "Get Live Perpetual Funding Rates",
      description:
        "Fetch live predicted perpetual funding rates, open interest, borrow rates, and spot carry legs via GET /api/v1/funding (ETag / 304 cached). Pass base (e.g. 'BTC,ETH') for targeted quotes, or omit base to sample the shared table. Requires COUNTROOM_API_KEY.",
      inputSchema: {
        base: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Optional canonical base ticker or comma-separated tickers (up to 100, e.g. 'BTC,ETH')."),
        spot: z
          .enum(["shared"])
          .optional()
          .describe("Set to 'shared' to deduplicate spot legs into a top-level spot[] array."),
        since: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Optional prior version token for incremental delta responses when spot='shared'."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Optional maximum rows when querying unfiltered funding (default 50, max 200)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ base, spot, since, limit }) => {
      if (!client.hasApiKey()) {
        return missingApiKeyResult("countroom_get_funding");
      }
      return runTool(async () => {
        const effectiveSpot = base ? spot : (spot ?? "shared");
        const res = await client.getFunding({ base, spot: effectiveSpot, since });
        const payload = base
          ? res.data
          : capFundingUnfiltered(res.data, limit ?? DEFAULT_LIST_LIMIT);
        return jsonToolResult({
          data: payload,
          _cache: { status: res.status, fromCache: res.fromCache },
        });
      });
    },
  );

  // ---------------------------------------------------------------------------
  // 7. PRIVATE: countroom_get_funding_stats (GET /api/v1/funding/stats)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_funding_stats",
    {
      title: "Get Historical Funding Statistics",
      description:
        "Fetch historical predicted funding mean, median, per-day rates, and threshold hit counts via GET /api/v1/funding/stats (History bucket: 1 req/s, burst 3). Supports window ('1d'|'3d'|'7d'|'14d'|'30d') or days (1|3|7|14|30) and optional venue/base filters. Requires COUNTROOM_API_KEY.",
      inputSchema: {
        days: z
          .union([
            z.literal(1),
            z.literal(3),
            z.literal(7),
            z.literal(14),
            z.literal(30),
          ])
          .optional()
          .describe("Lookback window in days (1, 3, 7, 14, or 30; maps to server window 1d..30d; default 7)."),
        window: z
          .enum(["1d", "3d", "7d", "14d", "30d"])
          .optional()
          .describe("Direct server lookback window ('1d', '3d', '7d', '14d', '30d'). Overrides days when provided."),
        venue: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Optional venue ID filter applied to stats rows (e.g. 'binance', 'bybit')."),
        base: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Optional canonical base ticker filter applied to stats rows (e.g. 'BTC', 'ETH')."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Optional maximum entries when unfiltered (default 50, max 200)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ days, window, venue, base, limit }) => {
      if (!client.hasApiKey()) {
        return missingApiKeyResult("countroom_get_funding_stats");
      }
      return runTool(async () => {
        const res = await client.getFundingStats({ days, window, venue, base });
        return jsonToolResult(filterFundingStats(res.data, { venue, base, limit }));
      });
    },
  );

  // ---------------------------------------------------------------------------
  // 8. PRIVATE: countroom_get_books (GET /api/v1/books)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_books",
    {
      title: "Get Pair L2 Order Books",
      description:
        "Fetch live L2 order books (top 20–50 levels) for a buy/sell instrument pair via GET /api/v1/books. Bids and asks are [price, qty] exact decimal string tuples. Note: Depth objects carry recvTs (Unix ms) and optional ts (ms) — there is no updatedAt field. First call for an unwatched pair may return null while the isolated per-key watch pool (5 pairs / 10 instruments, 60s TTL) subscribes. Requires COUNTROOM_API_KEY.",
      inputSchema: {
        buy: z
          .string()
          .trim()
          .min(1)
          .describe("Buy instrument key <venue>:<market>:<symbol> (e.g. 'binance:spot:BTCUSDT')."),
        sell: z
          .string()
          .trim()
          .min(1)
          .describe("Sell instrument key <venue>:<market>:<symbol> (e.g. 'bybit:perp:BTCUSDT')."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ buy, sell }) => {
      if (!client.hasApiKey()) {
        return missingApiKeyResult("countroom_get_books");
      }
      return runTool(async () => {
        const res = await client.getBooks(buy, sell);
        return jsonToolResult(res.data);
      });
    },
  );

  // ---------------------------------------------------------------------------
  // 9. PRIVATE: countroom_get_networks (GET /api/v1/networks or /networks/summary)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_networks",
    {
      title: "Get Transfer Networks & Contract Addresses",
      description:
        "Fetch per-exchange deposit/withdrawal chains, open/closed status, exact decimal withdraw fees, min withdraw amounts, and token contract addresses via GET /api/v1/networks?asset=<ASSET> (or /api/v1/networks/summary when asset is omitted). Requires COUNTROOM_API_KEY.",
      inputSchema: {
        asset: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .optional()
          .describe("Canonical asset ticker (e.g. 'USDT', 'BTC', 'ETH', 'ARB'). Omit for compact summary."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ asset }) => {
      if (!client.hasApiKey()) {
        return missingApiKeyResult("countroom_get_networks");
      }
      return runTool(async () => {
        if (asset) {
          const res = await client.getNetworks(asset);
          return jsonToolResult(res.data);
        }
        const res = await client.getNetworksSummary();
        return jsonToolResult(
          capLargeSummaryObject(
            res.data,
            "Pass asset='BTC' (or another ticker) for full per-network deposit/withdrawal fees and contract addresses.",
          ),
        );
      });
    },
  );

  // ---------------------------------------------------------------------------
  // 10. PRIVATE: countroom_get_borrow (GET /api/v1/borrow or /api/v1/borrow/summary)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_borrow",
    {
      title: "Get Spot-Margin Borrow Rates & Pools",
      description:
        "Fetch live spot-margin hourly borrow rates (exact decimal strings) and available borrow pools via GET /api/v1/borrow?asset=<ASSET>, or the compact per-venue catalog summary via GET /api/v1/borrow/summary when asset is omitted. Optional venue filter supported. Requires COUNTROOM_API_KEY.",
      inputSchema: {
        asset: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .optional()
          .describe("Optional canonical asset ticker (e.g. 'BTC', 'ETH'). Omit to retrieve per-venue borrow summary."),
        venue: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Optional venue ID filter (e.g. 'binance', 'okx', 'bybit')."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ asset, venue }) => {
      if (!client.hasApiKey()) {
        return missingApiKeyResult("countroom_get_borrow");
      }
      return runTool(async () => {
        const res = asset
          ? await client.getBorrow(asset)
          : await client.getBorrowSummary();
        return jsonToolResult(filterBorrowByVenue(res.data, venue));
      });
    },
  );

  // ---------------------------------------------------------------------------
  // 11. PRIVATE: countroom_get_depegs (GET /api/v1/depegs)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_get_depegs",
    {
      title: "Get Stablecoin & Pegged-Asset Depegs",
      description:
        "Fetch the live stablecoin and pegged-asset depeg tracker via GET /api/v1/depegs across spot, perp, and on-chain markets. Requires COUNTROOM_API_KEY.",
      inputSchema: {
        kind: z
          .enum(["spot", "perp", "chain"])
          .optional()
          .describe("Optional market kind filter ('spot', 'perp', or 'chain')."),
        place: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Optional venue or chain identifier filter."),
        asset: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Optional pegged asset ticker on the Depegs list (e.g. 'USDe', 'USDT', 'USDC')."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ kind, place, asset }) => {
      if (!client.hasApiKey()) {
        return missingApiKeyResult("countroom_get_depegs");
      }
      return runTool(async () => {
        const res = await client.getDepegs({ kind, place, asset });
        return jsonToolResult(res.data);
      });
    },
  );

  // ---------------------------------------------------------------------------
  // 12. PRIVATE: countroom_search_instruments (GET /api/v1/instruments/search)
  // ---------------------------------------------------------------------------
  server.registerTool(
    "countroom_search_instruments",
    {
      title: "Search Listed Instruments",
      description:
        "Search listed instruments across all 59 venues by ticker, symbol, venue, or market via GET /api/v1/instruments/search. Returns canonical <venue>:<market>:<symbol> keys and price multipliers. Requires COUNTROOM_API_KEY.",
      inputSchema: {
        q: z
          .string()
          .trim()
          .min(1)
          .max(128)
          .describe("Search query (up to 8 words / 128 bytes, e.g. 'BTC', 'PEPE perp', 'BTC binance')."),
        venue: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("Optional exact venue ID filter (e.g. 'binance', 'bybit')."),
        market: z
          .enum(["spot", "perp", "cfd"])
          .optional()
          .describe("Optional market type filter ('spot', 'perp', or 'cfd')."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Maximum results to return (1..100, default 40)."),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ q, venue, market, limit }) => {
      if (!client.hasApiKey()) {
        return missingApiKeyResult("countroom_search_instruments");
      }
      return runTool(async () => {
        const effectiveQuery = buildInstrumentSearchQuery(q, venue, market);
        const fetchLimit = venue || market ? 100 : limit;
        const res = await client.searchInstruments({
          q: effectiveQuery,
          venue,
          market,
          limit: fetchLimit,
        });
        return jsonToolResult(
          filterInstrumentsResponse(res.data, { venue, market, limit }),
        );
      });
    },
  );

  return server;
}
