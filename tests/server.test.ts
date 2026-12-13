import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import {
  BLOCKING_FLAGS,
  CountroomApiError,
  CountroomClient,
  isCleanOpportunity,
  type Opportunity,
  type VenueCatalog,
} from "../src/client.js";
import {
  API_SPEC_RESOURCE_URI,
  createCountroomMcpServer,
} from "../src/server.js";

const TEST_API_KEY = "cr_live_000000000000000000000000000000000000000000000000000000000000cafe";

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...init.headers,
    },
  });
}

function textResponse(
  body: string,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      ...headers,
    },
  });
}

function makeFixtureOpportunity(overrides: Partial<Opportunity> = {}): Opportunity {
  return {
    id: "binance:spot:BTCUSDT|bybit:perp:BTCUSDT",
    kind: "spot-perp",
    base: "BTC",
    buy: {
      venue: "binance",
      market: "spot",
      symbol: "BTCUSDT",
      price: "68420.15000000",
      qty: "1.25000000",
      updatedAt: 1_780_000_000_000,
    },
    sell: {
      venue: "bybit",
      market: "perp",
      symbol: "BTCUSDT",
      price: "68695.50",
      qty: "2.500",
      updatedAt: 1_780_000_000_000,
    },
    entryPct: 0.4024,
    exitPct: -0.12,
    feesPct: null,
    netPct: null,
    topNotional: 85_525.18,
    identity: { verdict: "same", by: "contract" },
    flags: [],
    openedAt: 1_780_000_000_000,
    ...overrides,
  };
}

async function createConnectedMcpPair(client: CountroomClient): Promise<{
  mcpClient: Client;
  close: () => Promise<void>;
}> {
  const server = createCountroomMcpServer(client);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcpClient = new Client({ name: "countroom-mcp-test-client", version: "0.1.0" });

  await Promise.all([
    server.connect(serverTransport),
    mcpClient.connect(clientTransport),
  ]);

  return {
    mcpClient,
    close: async () => {
      await mcpClient.close();
      await server.close();
    },
  };
}

function parseFirstTextContent(result: {
  content?: Array<{ type: string; text?: string }>;
}): unknown {
  const first = result.content?.[0];
  expect(first?.type).toBe("text");
  return JSON.parse(first?.text ?? "null");
}

describe("CountroomClient HTTP, ETag cache, and retry invariants", () => {
  it("caches responses by ETag and returns cached payload on 304 Not Modified", async () => {
    const statusFixture = {
      now: 1_780_000_000_000,
      state: "live",
      liveFeeds: 112,
      feeds: [{ venue: "binance", market: "spot", instruments: 420 }],
    };

    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        jsonResponse(statusFixture, { headers: { etag: '"status-v1"' } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 304 }));

    const client = new CountroomClient({ apiKey: "", fetch: fetchMock });

    const first = await client.getStatus();
    expect(first.status).toBe(200);
    expect(first.fromCache).toBe(false);
    expect(first.etag).toBe('"status-v1"');
    expect(first.data).toEqual(statusFixture);

    const second = await client.getStatus();
    expect(second.status).toBe(304);
    expect(second.fromCache).toBe(true);
    expect(second.etag).toBe('"status-v1"');
    expect(second.data).toEqual(statusFixture);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(secondHeaders["If-None-Match"]).toBe('"status-v1"');
    expect(secondHeaders.Authorization).toBeUndefined();
  });

  it("retries 429 key_rate and key_history_rate using Retry-After, then succeeds", async () => {
    const sleepCalls: number[] = [];
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: "rate limit exceeded", reason: "key_rate" },
          { status: 429, headers: { "retry-after": "2" } },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          { error: "history bucket limit", reason: "key_history_rate" },
          { status: 429, headers: { "retry-after": "1" } },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ window: "7d", hours: 168, rows: {} }),
      );

    const client = new CountroomClient({
      apiKey: TEST_API_KEY,
      fetch: fetchMock,
      maxRateLimitRetries: 2,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    const result = await client.getFundingStats({ days: 7 });
    expect(result.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleepCalls).toEqual([2000, 1000]);

    // Verify Bearer header sent and key never leaked into query params.
    const calledUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(calledUrl).toBe("https://countroom.org/api/v1/funding/stats?window=7d");
    expect(calledUrl).not.toContain(TEST_API_KEY);
    const reqHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(reqHeaders.Authorization).toBe(`Bearer ${TEST_API_KEY}`);
  });

  it("returns immediate structured errors without retrying on daily_quota, key_ip_limit, key_revoked, key_scope", async () => {
    const cases = [
      { status: 429, reason: "daily_quota", error: "daily 8 GiB transfer quota exhausted" },
      { status: 429, reason: "key_ip_limit", error: "more than 3 client subnets in 30m" },
      { status: 401, reason: "key_revoked", error: "api key revoked" },
      { status: 403, reason: "key_scope", error: "route outside api key scope" },
    ] as const;

    for (const c of cases) {
      const sleepMock = vi.fn(async () => {});
      const fetchMock = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(
          jsonResponse({ error: c.error, reason: c.reason }, { status: c.status }),
        );

      const client = new CountroomClient({
        apiKey: TEST_API_KEY,
        fetch: fetchMock,
        sleep: sleepMock,
      });

      await expect(client.getRows({ base: "BTC" })).rejects.toMatchObject({
        name: "CountroomApiError",
        status: c.status,
        reason: c.reason,
        message: c.error,
        isJson: true,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(sleepMock).not.toHaveBeenCalled();
    }
  });

  it("handles text/plain 400, 404, and 503 responses cleanly without crashing JSON parsing", async () => {
    for (const [status, body] of [
      [400, "unknown buy instrument\n"],
      [404, "not listed\n"],
      [503, "engine unavailable\n"],
    ] as const) {
      const fetchMock = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(textResponse(body, status));

      const client = new CountroomClient({ apiKey: TEST_API_KEY, fetch: fetchMock });

      try {
        await client.getBooks("binance:spot:BTCUSDT", "bybit:perp:BTCUSDT");
        expect.unreachable("Expected CountroomApiError");
      } catch (err) {
        expect(err).toBeInstanceOf(CountroomApiError);
        const apiErr = err as CountroomApiError;
        expect(apiErr.status).toBe(status);
        expect(apiErr.isJson).toBe(false);
        expect(apiErr.reason).toBeUndefined();
        expect(apiErr.message).toBe(body.trim());
        expect(apiErr.message).not.toContain(TEST_API_KEY);
      }
    }
  });

  it("correctly evaluates isCleanOpportunity across every blocking flag and identity verdict", () => {
    expect(isCleanOpportunity(makeFixtureOpportunity())).toBe(true);
    expect(isCleanOpportunity(makeFixtureOpportunity({ kind: "cfd" }))).toBe(true);
    expect(
      isCleanOpportunity(
        makeFixtureOpportunity({ identity: { verdict: "unknown" }, flags: ["low_oi"] }),
      ),
    ).toBe(true);
    expect(
      isCleanOpportunity(
        makeFixtureOpportunity({ identity: { verdict: "different" }, flags: [] }),
      ),
    ).toBe(false);

    for (const flag of BLOCKING_FLAGS) {
      expect(
        isCleanOpportunity(makeFixtureOpportunity({ flags: [flag] })),
      ).toBe(false);
    }
  });
});

describe("Countroom MCP Server (InMemoryTransport roundtrip & all 12 tools)", () => {
  it("lists all 12 MCP tools and serves countroom://api-spec resource", async () => {
    const client = new CountroomClient({ apiKey: "", fetch: vi.fn() });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      const { tools } = await mcpClient.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "countroom_get_books",
        "countroom_get_borrow",
        "countroom_get_depegs",
        "countroom_get_funding",
        "countroom_get_funding_stats",
        "countroom_get_networks",
        "countroom_get_opportunities",
        "countroom_get_preview_spreads",
        "countroom_get_spreads",
        "countroom_get_status",
        "countroom_get_venues",
        "countroom_search_instruments",
      ]);

      const { resources } = await mcpClient.listResources();
      expect(resources.some((r) => r.uri === API_SPEC_RESOURCE_URI)).toBe(true);

      const spec = await mcpClient.readResource({ uri: API_SPEC_RESOURCE_URI });
      const specText =
        spec.contents[0] && "text" in spec.contents[0] ? spec.contents[0].text : "";
      expect(specText).toContain("https://countroom.org/llms-api.txt");
      expect(specText).toContain("https://countroom.org/openapi.json");
      expect(specText).toContain("https://countroom.org/api");
    } finally {
      await close();
    }
  });

  it("filters countroom_get_venues while preserving exact null fees (never 0) with zero API key", async () => {
    const venueCatalogFixture: VenueCatalog = {
      ts: 1_780_000_000_000,
      count: 3,
      feesCheckedAt: "2026-12-01",
      venues: [
        {
          venue: "binance",
          markets: [
            { market: "spot", instruments: 420, live: true, takerFee: 0.001, makerFee: 0.001 },
            { market: "perp", instruments: 350, live: true, takerFee: 0.0005, makerFee: 0.0002 },
          ],
        },
        {
          venue: "hyperliquid",
          markets: [
            { market: "perp", instruments: 180, live: true, takerFee: null, makerFee: null },
            { market: "spot", instruments: 40, live: false, takerFee: null, makerFee: null },
          ],
        },
        {
          venue: "bybit",
          markets: [
            { market: "perp", instruments: 300, live: false, takerFee: 0.00055, makerFee: 0.0002 },
          ],
        },
      ],
    };

    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(jsonResponse(venueCatalogFixture));

    const client = new CountroomClient({ apiKey: "", fetch: fetchMock });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      const result = await mcpClient.callTool({
        name: "countroom_get_venues",
        arguments: { venue: "hyper", market: "perp", liveOnly: true },
      });
      expect(result.isError).toBe(false);

      const parsed = parseFirstTextContent(result as never) as VenueCatalog;
      expect(parsed.count).toBe(1);
      expect(parsed.feesCheckedAt).toBe("2026-12-01");
      expect(parsed.venues).toEqual([
        {
          venue: "hyperliquid",
          markets: [
            {
              market: "perp",
              instruments: 180,
              live: true,
              takerFee: null,
              makerFee: null,
            },
          ],
        },
      ]);
      // Strict null check — never 0.
      expect(parsed.venues[0]?.markets[0]?.takerFee).toBeNull();
      expect(parsed.venues[0]?.markets[0]?.makerFee).toBeNull();
      expect(parsed.venues[0]?.markets[0]?.takerFee).not.toBe(0);
    } finally {
      await close();
    }
  });

  it("returns clean onboarding guidance (isError: false) for private tools when COUNTROOM_API_KEY is unset", async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>();
    const client = new CountroomClient({ apiKey: "", fetch: fetchMock });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      const result = await mcpClient.callTool({
        name: "countroom_get_spreads",
        arguments: { base: "BTC", cleanOnly: true },
      });

      expect(result.isError).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();

      const payload = parseFirstTextContent(result as never) as {
        authRequired: boolean;
        apiAccessUrl: string;
        message: string;
        freeToolsAvailableWithoutKey: Array<{ name: string }>;
      };
      expect(payload.authRequired).toBe(true);
      expect(payload.apiAccessUrl).toBe("https://countroom.org/api");
      expect(payload.message).toContain("$100/mo");
      expect(payload.message).toContain("https://countroom.org/api");
      expect(payload.freeToolsAvailableWithoutKey.map((t) => t.name)).toEqual([
        "countroom_get_status",
        "countroom_get_venues",
        "countroom_get_preview_spreads",
      ]);
    } finally {
      await close();
    }
  });

  it("strips blocking flags and identity.verdict === 'different' when countroom_get_spreads cleanOnly=true", async () => {
    const cleanRow = makeFixtureOpportunity({
      id: "clean-1",
      flags: [],
      identity: { verdict: "same" },
    });
    const staleRow = makeFixtureOpportunity({
      id: "bad-stale",
      flags: ["stale"],
      identity: { verdict: "same" },
    });
    const blockedTransferRow = makeFixtureOpportunity({
      id: "bad-transfer",
      flags: ["transfer_blocked"],
      identity: { verdict: "same" },
    });
    const rfqRow = makeFixtureOpportunity({
      id: "bad-rfq",
      flags: ["rfq"],
      identity: { verdict: "same" },
    });
    const mismatchRow = makeFixtureOpportunity({
      id: "bad-identity",
      flags: [],
      identity: { verdict: "different", by: "contract" },
    });

    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      jsonResponse({
        ts: 1_780_000_000_000,
        total: 5,
        rows: [cleanRow, staleRow, blockedTransferRow, rfqRow, mismatchRow],
      }),
    );

    const client = new CountroomClient({ apiKey: TEST_API_KEY, fetch: fetchMock });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      const result = await mcpClient.callTool({
        name: "countroom_get_spreads",
        arguments: { base: "BTC", limit: 250, cleanOnly: true },
      });
      expect(result.isError).toBe(false);

      const parsed = parseFirstTextContent(result as never) as {
        rows: Opportunity[];
        cleanOnly: boolean;
        filteredOut: number;
      };
      expect(parsed.cleanOnly).toBe(true);
      expect(parsed.filteredOut).toBe(4);
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0]?.id).toBe("clean-1");
      // Exact decimal string & strict null preserved.
      expect(parsed.rows[0]?.buy.price).toBe("68420.15000000");
      expect(parsed.rows[0]?.feesPct).toBeNull();

      const calledUrl = String(fetchMock.mock.calls[0]?.[0]);
      expect(calledUrl).toBe("https://countroom.org/api/v1/rows?base=BTC&limit=250");
    } finally {
      await close();
    }
  });

  it("roundtrips private tools (books, funding stats, borrow, networks, depegs, instrument search, opportunities, funding)", async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = new URL(String(input));
      switch (url.pathname) {
        case "/api/v1/preview":
          return jsonResponse({ ts: 1, total: 9, rows: [] });
        case "/api/v1/opportunities":
          return jsonResponse({
            ts: 1,
            total: 2,
            rows: [
              makeFixtureOpportunity({ id: "eth-clean", base: "ETH" }),
              makeFixtureOpportunity({ id: "eth-gap", base: "ETH", flags: ["index_gap"] }),
            ],
          });
        case "/api/v1/funding":
          return jsonResponse({ version: 42, rows: [], spot: [] });
        case "/api/v1/funding/stats":
          return jsonResponse({
            window: url.searchParams.get("window") ?? "7d",
            hours: 168,
            rows: {
              "binance:perp:BTCUSDT": { mean: 0.0001, median: 0.0001, hours: 168 },
              "binance:perp:ETHUSDT": { mean: 0.0002, median: 0.0002, hours: 168 },
              "bybit:perp:BTCUSDT": { mean: 0.00015, median: 0.00012, hours: 168 },
            },
          });
        case "/api/v1/books":
          return jsonResponse({
            buy: {
              venue: "binance",
              market: "spot",
              symbol: "BTCUSDT",
              bids: [["68420.10", "0.5000"]],
              asks: [["68420.20", "1.2500"]],
              recvTs: 1_780_000_000_123,
            },
            sell: null,
          });
        case "/api/v1/networks":
          return jsonResponse({
            asset: url.searchParams.get("asset"),
            venues: { binance: [{ network: "ARB", withdrawFee: "0.00010000" }] },
          });
        case "/api/v1/networks/summary":
          return jsonResponse({
            ts: 1,
            assets: { BTC: { binance: { deposit: "open", withdraw: "open" } } },
          });
        case "/api/v1/borrow/summary":
          return jsonResponse({
            ts: 1,
            venues: [
              { venue: "binance", assets: 250 },
              { venue: "okx", assets: 180 },
            ],
          });
        case "/api/v1/borrow":
          return jsonResponse({
            asset: url.searchParams.get("asset"),
            rows: [
              { venue: "binance", hourlyRate: "0.00001250" },
              { venue: "bybit", hourlyRate: "0.00002000" },
            ],
          });
        case "/api/v1/depegs":
          return jsonResponse({ ts: 1, asset: url.searchParams.get("asset"), rows: [] });
        case "/api/v1/instruments/search":
          return jsonResponse({
            items: [
              {
                key: "binance:spot:BTCUSDT",
                venue: "binance",
                market: "spot",
                symbol: "BTCUSDT",
                base: "BTC",
                quote: "USDT",
                multiplier: 1,
              },
              {
                key: "binance:perp:BTCUSDT",
                venue: "binance",
                market: "perp",
                symbol: "BTCUSDT",
                base: "BTC",
                quote: "USDT",
                multiplier: 1,
              },
              {
                key: "bybit:perp:BTCUSDT",
                venue: "bybit",
                market: "perp",
                symbol: "BTCUSDT",
                base: "BTC",
                quote: "USDT",
                multiplier: 1,
              },
            ],
          });
        default:
          return textResponse("not found", 404);
      }
    });

    const client = new CountroomClient({ apiKey: TEST_API_KEY, fetch: fetchMock });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      // Preview spreads (public)
      const preview = await mcpClient.callTool({
        name: "countroom_get_preview_spreads",
        arguments: {},
      });
      expect(preview.isError).toBe(false);

      // Opportunities with cleanOnly
      const opps = await mcpClient.callTool({
        name: "countroom_get_opportunities",
        arguments: { base: "eth", cleanOnly: true },
      });
      const oppsData = parseFirstTextContent(opps as never) as {
        rows: Opportunity[];
        filteredOut: number;
      };
      expect(oppsData.rows.map((r) => r.id)).toEqual(["eth-clean"]);
      expect(oppsData.filteredOut).toBe(1);

      // Funding shared
      const funding = await mcpClient.callTool({
        name: "countroom_get_funding",
        arguments: { spot: "shared" },
      });
      expect(funding.isError).toBe(false);

      // Funding stats filtered by venue + base
      const stats = await mcpClient.callTool({
        name: "countroom_get_funding_stats",
        arguments: { days: 7, venue: "binance", base: "BTC" },
      });
      const statsData = parseFirstTextContent(stats as never) as {
        rows: Record<string, unknown>;
        matchedCount: number;
        totalCount: number;
      };
      expect(Object.keys(statsData.rows)).toEqual(["binance:perp:BTCUSDT"]);
      expect(statsData.matchedCount).toBe(1);
      expect(statsData.totalCount).toBe(3);

      // Books preserving recvTs and null unwatched leg
      const books = await mcpClient.callTool({
        name: "countroom_get_books",
        arguments: {
          buy: "binance:spot:BTCUSDT",
          sell: "bybit:perp:BTCUSDT",
        },
      });
      const booksData = parseFirstTextContent(books as never) as {
        buy: { recvTs: number; bids: [string, string][] };
        sell: null;
      };
      expect(booksData.buy.recvTs).toBe(1_780_000_000_123);
      expect(booksData.buy.bids[0]).toEqual(["68420.10", "0.5000"]);
      expect(booksData.sell).toBeNull();

      // Networks (asset-specific + omitted-asset summary)
      const networks = await mcpClient.callTool({
        name: "countroom_get_networks",
        arguments: { asset: "ETH" },
      });
      expect(networks.isError).toBe(false);

      const networksSummary = await mcpClient.callTool({
        name: "countroom_get_networks",
        arguments: {},
      });
      expect(networksSummary.isError).toBe(false);
      const networksSummaryData = parseFirstTextContent(networksSummary as never) as {
        assets: Record<string, unknown>;
      };
      expect(Object.keys(networksSummaryData.assets)).toEqual(["BTC"]);

      // Borrow summary (omitted asset) + venue filter
      const borrowSummary = await mcpClient.callTool({
        name: "countroom_get_borrow",
        arguments: { venue: "binance" },
      });
      const borrowSummaryData = parseFirstTextContent(borrowSummary as never) as {
        venues: Array<{ venue: string }>;
      };
      expect(borrowSummaryData.venues).toEqual([{ venue: "binance", assets: 250 }]);

      // Borrow specific asset + venue filter
      const borrowAsset = await mcpClient.callTool({
        name: "countroom_get_borrow",
        arguments: { asset: "BTC", venue: "bybit" },
      });
      const borrowAssetData = parseFirstTextContent(borrowAsset as never) as {
        rows: Array<{ venue: string; hourlyRate: string }>;
      };
      expect(borrowAssetData.rows).toEqual([
        { venue: "bybit", hourlyRate: "0.00002000" },
      ]);

      // Depegs
      const depegs = await mcpClient.callTool({
        name: "countroom_get_depegs",
        arguments: { kind: "spot", asset: "USDe" },
      });
      expect(depegs.isError).toBe(false);

      // Instrument search filtered by venue + market
      const search = await mcpClient.callTool({
        name: "countroom_search_instruments",
        arguments: { q: "BTC", venue: "binance", market: "perp", limit: 10 },
      });
      const searchData = parseFirstTextContent(search as never) as {
        items: Array<{ key: string }>;
      };
      expect(searchData.items.map((i) => i.key)).toEqual(["binance:perp:BTCUSDT"]);
    } finally {
      await close();
    }
  });

  it("surfaces text/plain 404 errors as structured MCP tool error results", async () => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(textResponse("asset is not on the Depegs list", 400));

    const client = new CountroomClient({ apiKey: TEST_API_KEY, fetch: fetchMock });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      const result = await mcpClient.callTool({
        name: "countroom_get_depegs",
        arguments: { asset: "NOT_A_PEG" },
      });
      expect(result.isError).toBe(true);
      const errData = parseFirstTextContent(result as never) as {
        status: number;
        error: string;
        reason: null;
      };
      expect(errData.status).toBe(400);
      expect(errData.error).toBe("asset is not on the Depegs list");
      expect(errData.reason).toBeNull();
    } finally {
      await close();
    }
  });

  it("enforces Hosted MCP schema parity (opportunities limit, funding unfiltered cap, funding_stats days<=30, limit)", async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/v1/opportunities") {
        return jsonResponse({
          ts: 1,
          total: 3,
          rows: [
            makeFixtureOpportunity({ id: "btc-1" }),
            makeFixtureOpportunity({ id: "btc-2" }),
            makeFixtureOpportunity({ id: "btc-3" }),
          ],
        });
      }
      if (url.pathname === "/api/v1/funding") {
        return jsonResponse({
          version: 99,
          rows: Array.from({ length: 10 }, (_, i) => ({ venue: "binance", symbol: `C${i}USDT`, rate: 0.0001 })),
          spot: [[{ venue: "binance", symbol: "BTCUSDT" }]],
        });
      }
      if (url.pathname === "/api/v1/funding/stats") {
        return jsonResponse({
          window: url.searchParams.get("window"),
          hours: 168,
          rows: {
            "binance:perp:BTCUSDT": { mean: 0.0001, median: 0.0001, hours: 168 },
            "binance:perp:ETHUSDT": { mean: 0.0002, median: 0.0002, hours: 168 },
            "bybit:perp:SOLUSDT": { mean: 0.0003, median: 0.0003, hours: 168 },
          },
        });
      }
      return textResponse("not found", 404);
    });

    const client = new CountroomClient({ apiKey: TEST_API_KEY, fetch: fetchMock });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      // opportunities supports limit and sets totalRows/truncated
      const opps = await mcpClient.callTool({
        name: "countroom_get_opportunities",
        arguments: { base: "BTC", limit: 2 },
      });
      const oppsData = parseFirstTextContent(opps as never) as {
        rows: Opportunity[];
        totalRows: number;
        truncated: boolean;
      };
      expect(oppsData.rows).toHaveLength(2);
      expect(oppsData.totalRows).toBe(3);
      expect(oppsData.truncated).toBe(true);

      // funding unfiltered defaults to spot=shared and enforces limit
      const fund = await mcpClient.callTool({
        name: "countroom_get_funding",
        arguments: { limit: 3 },
      });
      const fundData = parseFirstTextContent(fund as never) as {
        data: { rows: unknown[]; totalRows: number; truncated: boolean; spot?: unknown };
      };
      expect(fundData.data.rows).toHaveLength(3);
      expect(fundData.data.totalRows).toBe(10);
      expect(fundData.data.truncated).toBe(true);
      expect(fundData.data.spot).toBeUndefined();

      // funding_stats supports limit and rejects days: 90 via schema validation
      const stats = await mcpClient.callTool({
        name: "countroom_get_funding_stats",
        arguments: { days: 7, limit: 2 },
      });
      const statsData = parseFirstTextContent(stats as never) as {
        rows: Record<string, unknown>;
        matchedCount: number;
        totalCount: number;
        truncated: boolean;
      };
      expect(Object.keys(statsData.rows)).toHaveLength(2);
      expect(statsData.matchedCount).toBe(3);
      expect(statsData.totalCount).toBe(3);
      expect(statsData.truncated).toBe(true);

      const invalidDays = await mcpClient.callTool({
        name: "countroom_get_funding_stats",
        arguments: { days: 90 },
      });
      expect(invalidDays.isError).toBe(true);
      const invalidText =
        (invalidDays.content as Array<{ type: string; text?: string }>)?.[0]?.text ?? "";
      expect(invalidText).toContain("days");
    } finally {
      await close();
    }
  });

  it("filters and caps real borrow.Summary nested assets map by venue without leaking other venues", async () => {
    const summaryAssets: Record<string, Record<string, unknown>> = {
      ONLY_OKX: {
        okx: { hourlyRate: "0.00004000", poolKnown: true, pool: "500" },
      },
    };
    for (let i = 0; i < 65; i++) {
      const coin = `COIN${String(i).padStart(2, "0")}`;
      summaryAssets[coin] = {
        binance: { hourlyRate: "0.00001250", poolKnown: false, marginType: "cross" },
        okx: { hourlyRate: "0.00002000", poolKnown: true, pool: "1000" },
      };
    }

    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/v1/borrow/summary") {
        return jsonResponse({
          ts: 1_780_000_000_000,
          venues: {
            binance: { status: "ok", assets: 65 },
            okx: { status: "ok", assets: 66 },
          },
          assets: summaryAssets,
        });
      }
      if (url.pathname === "/api/v1/borrow") {
        return jsonResponse({
          asset: url.searchParams.get("asset"),
          ts: 1_780_000_000_000,
          venues: {
            binance: { status: "ok", listed: true, offers: [{ venue: "binance", hourlyRate: "0.00001250" }] },
            okx: { status: "ok", listed: true, offers: [{ venue: "okx", hourlyRate: "0.00001000" }] },
          },
        });
      }
      return textResponse("not found", 404);
    });

    const client = new CountroomClient({ apiKey: TEST_API_KEY, fetch: fetchMock });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      // Summary filtered by venue='BINANCE' (case-insensitive):
      // 1) filters venues to binance only
      // 2) filters each coin's inner map to binance only (no okx leaks) and omits ONLY_OKX
      // 3) caps 65 matching coins to DEFAULT_LIST_LIMIT (50) with totalEntries/truncated/hint
      const res = await mcpClient.callTool({
        name: "countroom_get_borrow",
        arguments: { venue: "BINANCE" },
      });
      expect(res.isError).toBe(false);
      const parsed = parseFirstTextContent(res as never) as {
        venues: Record<string, unknown>;
        assets: Record<string, Record<string, unknown>>;
        totalEntries: number;
        truncated: boolean;
        hint: string;
      };
      expect(Object.keys(parsed.venues)).toEqual(["binance"]);
      expect(parsed.totalEntries).toBe(65);
      expect(parsed.truncated).toBe(true);
      expect(parsed.hint).toContain("asset='BTC'");
      expect(Object.keys(parsed.assets)).toHaveLength(50);
      expect(parsed.assets.ONLY_OKX).toBeUndefined();
      for (const inner of Object.values(parsed.assets)) {
        expect(Object.keys(inner)).toEqual(["binance"]);
      }

      // AssetView (/api/v1/borrow?asset=BTC) normalizes lowercase asset and filters venues map cleanly
      const assetRes = await mcpClient.callTool({
        name: "countroom_get_borrow",
        arguments: { asset: "btc", venue: "OKX" },
      });
      expect(assetRes.isError).toBe(false);
      const assetParsed = parseFirstTextContent(assetRes as never) as {
        asset: string;
        venues: Record<string, unknown>;
      };
      expect(assetParsed.asset).toBe("BTC");
      expect(Object.keys(assetParsed.venues)).toEqual(["okx"]);
      expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
        "https://countroom.org/api/v1/borrow?asset=BTC",
      );
    } finally {
      await close();
    }
  });

  it("normalizes lowercase base/bases and uppercase venue/market across spreads, funding, quotes, and client helpers", async () => {
    const seenUrls: string[] = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const rawUrl = String(input);
      seenUrls.push(rawUrl);
      const url = new URL(rawUrl);
      if (url.pathname === "/api/v1/rows") {
        // Strict Go backend simulation: only uppercase base='BTC' and lowercase venue='binance' match!
        const base = url.searchParams.get("base");
        const venue = url.searchParams.get("venue");
        const matches =
          base === "BTC" && (!venue || venue === "binance")
            ? [makeFixtureOpportunity({ base: "BTC" })]
            : [];
        return jsonResponse({ ts: 1, total: matches.length, rows: matches });
      }
      if (url.pathname === "/api/v1/funding") {
        const base = url.searchParams.get("base");
        const rows =
          base === "BTC"
            ? [{ venue: "binance", symbol: "BTCUSDT", base: "BTC", rate: 0.0001 }]
            : base === "BTC,ETH"
              ? [
                  { venue: "binance", symbol: "BTCUSDT", base: "BTC", rate: 0.0001 },
                  { venue: "binance", symbol: "ETHUSDT", base: "ETH", rate: 0.0002 },
                ]
              : [];
        return jsonResponse(rows);
      }
      if (url.pathname === "/api/v1/quotes") {
        return jsonResponse({ ts: 1, assets: { BTC: [], ETH: [] } });
      }
      return jsonResponse({ ok: true });
    });

    const client = new CountroomClient({ apiKey: TEST_API_KEY, fetch: fetchMock });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      const spreads = await mcpClient.callTool({
        name: "countroom_get_spreads",
        arguments: { base: "btc", venue: "BINANCE", limit: 10 },
      });
      expect(spreads.isError).toBe(false);
      const spreadsParsed = parseFirstTextContent(spreads as never) as {
        rows: Opportunity[];
      };
      expect(spreadsParsed.rows).toHaveLength(1);

      const fundingSingle = await mcpClient.callTool({
        name: "countroom_get_funding",
        arguments: { base: "btc" },
      });
      expect(fundingSingle.isError).toBe(false);
      const fundingSingleParsed = parseFirstTextContent(fundingSingle as never) as {
        data: unknown[];
      };
      expect(fundingSingleParsed.data).toHaveLength(1);

      const fundingMulti = await mcpClient.callTool({
        name: "countroom_get_funding",
        arguments: { base: " btc , eth " },
      });
      expect(fundingMulti.isError).toBe(false);
      const fundingMultiParsed = parseFirstTextContent(fundingMulti as never) as {
        data: unknown[];
      };
      expect(fundingMultiParsed.data).toHaveLength(2);

      await client.getQuotes({ bases: [" btc ", "eth"] });
      await client.getOpportunities(" eth ");
      await client.getFundingStats({ window: "7d", venue: " ByBit ", base: " sol " });
      await client.getBorrow(" btc ", " OKX ");
      await client.searchInstruments({ q: " pepe ", venue: " XT ", market: " PERP ", limit: 50 });

      expect(seenUrls).toEqual([
        "https://countroom.org/api/v1/rows?base=BTC&venue=binance&limit=10",
        "https://countroom.org/api/v1/funding?base=BTC",
        "https://countroom.org/api/v1/funding?base=BTC%2CETH",
        "https://countroom.org/api/v1/quotes?bases=BTC%2CETH",
        "https://countroom.org/api/v1/opportunities?base=ETH",
        "https://countroom.org/api/v1/funding/stats?window=7d&venue=bybit&base=SOL",
        "https://countroom.org/api/v1/borrow?asset=BTC&venue=okx",
        "https://countroom.org/api/v1/instruments/search?q=pepe&venue=xt&market=perp&limit=50",
      ]);
    } finally {
      await close();
    }
  });

  it("returns matches for late-alphabetical venues like venue='xt' past index 100 in countroom_search_instruments", async () => {
    // Build 115 alphabetical BTC instruments before 'xt' + 2 'xt' instruments at index 115..116,
    // mimicking compare.go's 100-item search cap across 59+ venues.
    const allItems = Array.from({ length: 115 }, (_, idx) => {
      const v = `venue${String(idx).padStart(3, "0")}`;
      return {
        key: `${v}:perp:BTCUSDT`,
        venue: v,
        market: "perp" as const,
        symbol: "BTCUSDT",
        base: "BTC",
        quote: "USDT",
        multiplier: 1,
      };
    });
    allItems.push(
      {
        key: "xt:spot:BTC_USDT",
        venue: "xt",
        market: "spot" as unknown as "perp",
        symbol: "BTC_USDT",
        base: "BTC",
        quote: "USDT",
        multiplier: 1,
      },
      {
        key: "xt:perp:BTC_USDT",
        venue: "xt",
        market: "perp",
        symbol: "BTC_USDT",
        base: "BTC",
        quote: "USDT",
        multiplier: 1,
      },
    );

    const seenSearchUrls: URL[] = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = new URL(String(input));
      seenSearchUrls.push(url);
      // Simulate pre-deploy compare.go server: ignores ?venue= param, matches all words in ?q=
      // against base/symbol/venue/market, sorts by key, and truncates at ?limit= (max 100).
      const words = (url.searchParams.get("q") ?? "")
        .trim()
        .toUpperCase()
        .split(/\s+/)
        .filter(Boolean);
      const maxLimit = Math.min(Number(url.searchParams.get("limit") ?? "40"), 100);
      const matched = allItems
        .filter((h) =>
          words.every(
            (w) =>
              h.base === w ||
              h.symbol.toUpperCase().includes(w) ||
              h.venue.toUpperCase().includes(w) ||
              h.market.toUpperCase() === w,
          ),
        )
        .slice(0, maxLimit);
      return jsonResponse({ items: matched });
    });

    const client = new CountroomClient({ apiKey: TEST_API_KEY, fetch: fetchMock });
    const { mcpClient, close } = await createConnectedMcpPair(client);

    try {
      const result = await mcpClient.callTool({
        name: "countroom_search_instruments",
        arguments: { q: "BTC", venue: "XT" },
      });
      expect(result.isError).toBe(false);
      const parsed = parseFirstTextContent(result as never) as {
        items: Array<{ key: string; venue: string }>;
      };
      expect(parsed.items.map((i) => i.key)).toEqual([
        "xt:spot:BTC_USDT",
        "xt:perp:BTC_USDT",
      ]);

      expect(seenSearchUrls).toHaveLength(1);
      const searchUrl = seenSearchUrls[0]!;
      expect(searchUrl.searchParams.get("venue")).toBe("xt");
      expect(searchUrl.searchParams.get("limit")).toBe("100");
      expect(searchUrl.searchParams.get("q")).toBe("BTC xt");
    } finally {
      await close();
    }
  });
});
