# @countroom/mcp-server

[![CI](https://github.com/ace-counts/countroom-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/ace-counts/countroom-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/%40countroom%2Fmcp-server.svg)](https://www.npmjs.com/package/@countroom/mcp-server)
[![npm downloads](https://img.shields.io/npm/dm/%40countroom%2Fmcp-server.svg)](https://www.npmjs.com/package/@countroom/mcp-server)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Official **Model Context Protocol (MCP)** server for [Countroom](https://countroom.org/mcp) — real-time cross-venue crypto arbitrage spreads, perpetual funding rates, spot-margin borrow rates, L2 order books, transfer networks, and stablecoin depegs across **59 CEX, DEX, and RWA venues**.

- **Read-only by design:** No trading endpoints, no exchange trading keys accepted.
- **Two ways to connect:**
  1. **Zero-install Hosted Remote MCP** at `https://countroom.org/mcp` (Streamable HTTP with automatic **OAuth 2.1 + PKCE** browser sign-in, or optional `Bearer cr_live_...` for headless/CI — included in API Access `$100/mo`, no Node.js or npm required).
  2. **Local stdio package (`@countroom/mcp-server`)** — 3 public tools work immediately with **no API key** (`status`, `venues` with verified default fees, and live masked `preview` spreads), plus all 9 full market-data tools when `COUNTROOM_API_KEY` is set.
- **Quota-friendly:** Built-in `ETag` / `If-None-Match` (`304 Not Modified`) caching and bounded `Retry-After` handling for `429 key_rate` / `key_history_rate`.
- **Precision-first:** Preserves exact venue decimal strings and strict `null` provenance (unverified fees and missing data are always `null`, never `0`).

---

## Option 1: Hosted Remote MCP (Recommended — Zero Install, OAuth 2.1)

Connect Claude Code, Codex, Google Antigravity, Cursor, Claude.ai / Desktop, or VS Code directly to **`https://countroom.org/mcp`** with **zero local packages and zero manual API key header** — automatic **OAuth 2.1 + PKCE + Dynamic Client Registration** (`scope: mcp:read`) handles browser sign-in and lets you revoke connected apps anytime in [Account → API](https://countroom.org/account?tab=api). Included in standalone **API Access ($100/mo)**.

- **Endpoint:** `https://countroom.org/mcp`
- **Setup guide:** [https://countroom.org/mcp](https://countroom.org/mcp)
- **Public unauthenticated catalog:** [https://countroom.org/.well-known/mcp/server-card.json](https://countroom.org/.well-known/mcp/server-card.json) · [/.well-known/mcp.json](https://countroom.org/.well-known/mcp.json)
- **OAuth 2.1 discovery:** [/.well-known/oauth-protected-resource](https://countroom.org/.well-known/oauth-protected-resource) · [/.well-known/oauth-authorization-server](https://countroom.org/.well-known/oauth-authorization-server)

**Claude Code (automatic browser OAuth 2.1):**

```bash
claude mcp add --transport http countroom https://countroom.org/mcp
```

**Cursor (`.cursor/mcp.json` — or one-click install via `cursor://anysphere.cursor-deeplink/mcp/install?name=countroom&config=eyJ1cmwiOiJodHRwczovL2NvdW50cm9vbS5vcmcvbWNwIn0=`):**

```json
{
  "mcpServers": {
    "countroom": {
      "url": "https://countroom.org/mcp"
    }
  }
}
```

**Claude.ai / Claude Desktop:** `Settings -> Connectors -> Add custom connector` → Name `Countroom`, URL `https://countroom.org/mcp`.

**VS Code (`.vscode/mcp.json`):**

```json
{
  "servers": {
    "countroom": {
      "type": "http",
      "url": "https://countroom.org/mcp"
    }
  }
}
```

**Codex (automatic browser OAuth 2.1):**

```bash
codex mcp add countroom --url https://countroom.org/mcp
codex mcp login countroom
```

**Google Antigravity (`agy mcp add` or `~/.gemini/config/mcp_config.json`):**

```bash
agy mcp add countroom https://countroom.org/mcp
```

Or in `~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "countroom": {
      "url": "https://countroom.org/mcp"
    }
  }
}
```

**Headless / CI (manual Bearer API key, no browser):**

```bash
claude mcp add --transport http countroom \
  https://countroom.org/mcp \
  --header "Authorization: Bearer $COUNTROOM_API_KEY"
```

---

## Option 2: Local stdio MCP Server (Zero-Key Public Mode)

Requires **Node.js 20+**.

### Via `npx` from npm (recommended)

```bash
npx -y @countroom/mcp-server
```

To unlock all 9 full market-data tools (live spreads, opportunities, funding, L2 books, transfer networks, margin borrow, depegs, and instrument search), subscribe to **API Access ($100/mo)** at **[https://countroom.org/api](https://countroom.org/api)** and set `COUNTROOM_API_KEY=cr_live_...`.

### From GitHub (source build)

```bash
git clone https://github.com/ace-counts/countroom-mcp.git
cd countroom-mcp
npm ci
npm run build
node dist/index.js
```

Point your MCP client at the built script (`command: "node"`, `args: ["/path/to/countroom-mcp/dist/index.js"]`), or check out a specific commit/tag for reproducible builds.

---

## Local stdio Client Setup (via `npx`)

All configurations below work **immediately with no API key** (omit the `env` block for the 3 public tools, or add `COUNTROOM_API_KEY` for all 12 tools). For zero-install browser OAuth 2.1, use the Hosted Remote MCP at `https://countroom.org/mcp` above.

### Claude Desktop

Add to your `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows: `%APPDATA%\Claude\claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "countroom": {
      "command": "npx",
      "args": ["-y", "@countroom/mcp-server"],
      "env": {
        "COUNTROOM_API_KEY": "cr_live_your_key_optional"
      }
    }
  }
}
```

### Cursor

Add to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "countroom": {
      "command": "npx",
      "args": ["-y", "@countroom/mcp-server"],
      "env": {
        "COUNTROOM_API_KEY": "cr_live_your_key_optional"
      }
    }
  }
}
```

### VS Code

Add to `.vscode/mcp.json`:

```json
{
  "servers": {
    "countroom": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@countroom/mcp-server"],
      "env": {
        "COUNTROOM_API_KEY": "cr_live_your_key_optional"
      }
    }
  }
}
```

### Google Antigravity

Add via CLI (`~/.gemini/config/mcp_config.json`) or edit `~/.gemini/config/mcp_config.json` directly:

```json
{
  "mcpServers": {
    "countroom": {
      "command": "npx",
      "args": ["-y", "@countroom/mcp-server"],
      "env": {
        "COUNTROOM_API_KEY": "cr_live_your_key_optional"
      }
    }
  }
}
```

### Codex

```bash
codex mcp add countroom -- npx -y @countroom/mcp-server
```

### Claude Code

Add via the Claude Code CLI (zero-key start):

```bash
claude mcp add countroom -- npx -y @countroom/mcp-server
```

Or with an API key:

```bash
claude mcp add countroom -e COUNTROOM_API_KEY=cr_live_your_key -- npx -y @countroom/mcp-server
```

Or add directly to `.mcp.json`:

```json
{
  "mcpServers": {
    "countroom": {
      "command": "npx",
      "args": ["-y", "@countroom/mcp-server"],
      "env": {
        "COUNTROOM_API_KEY": "cr_live_your_key_optional"
      }
    }
  }
}
```

---

## Available Tools (12) & Resource (1)

### Free Public Tools (No API Key Required on Local stdio)

| Tool | Endpoint | Description |
| --- | --- | --- |
| `countroom_get_status` | `GET /api/v1/status` | Live feed health (`live` \| `delayed` \| `down`), active feed count, per-venue/market instrument counts, and server clock (Unix ms). ETag-cached. |
| `countroom_get_venues` | `GET /api/v1/venues` | Connected venue catalog across 59 venues with active markets (`spot`, `perp`, `cfd`), liveness, and verified default maker/taker fees (`null` when unverified, never `0`). Supports `venue`, `market`, and `liveOnly` filters. ETag-cached. |
| `countroom_get_preview_spreads` | `GET /api/v1/preview` | Up to 9 live masked top arbitrage spreads (real venues, markets, `entryPct`, `feesPct`, `netPct`, `topNotional`, `sizes`, `openedAt`; tickers/symbols/prices masked). ETag-cached. |

### Full Market Data Tools (`API Access $100/mo` — `COUNTROOM_API_KEY`)

Calling any tool below without `COUNTROOM_API_KEY` returns a clean guidance payload linking to [https://countroom.org/api](https://countroom.org/api) and listing the 3 free tools above.

| Tool | Endpoint | Key Parameters | Description |
| --- | --- | --- | --- |
| `countroom_get_spreads` | `GET /api/v1/rows` | `base`, `venue`, `market`, `unusual`, `limit` (`<= 500`), `cleanOnly` | Filtered live arbitrage opportunities. `cleanOnly=true` strips blocking flags and `identity.verdict === "different"`. |
| `countroom_get_opportunities` | `GET /api/v1/opportunities?base=` | `base` (required), `cleanOnly`, `limit` (`<= 500`) | All live `Opportunity` rows for one canonical base ticker. ETag-cached. |
| `countroom_get_funding` | `GET /api/v1/funding` | `base`, `spot: "shared"`, `since`, `limit` (`<= 200`) | Live predicted perpetual funding rates, open interest, borrow rates, and spot carry legs. Supports incremental diffs via `spot="shared"` + `since`. ETag-cached. |
| `countroom_get_funding_stats` | `GET /api/v1/funding/stats` | `window` (`1d`..`30d`) or `days` (`1`\|`3`\|`7`\|`14`\|`30`), `venue`, `base`, `limit` (`<= 200`) | Historical predicted funding mean, median, per-day rates, and threshold hit counts (History bucket: 1 req/s, burst 3). |
| `countroom_get_books` | `GET /api/v1/books` | `buy`, `sell` (`<venue>:<market>:<symbol>`) | Live L2 order books (top 20–50 levels) for a buy/sell pair. Depth uses `recvTs` (ms), not `updatedAt`. |
| `countroom_get_networks` | `GET /api/v1/networks` / `/networks/summary` | `asset` (optional) | Per-exchange deposit/withdrawal chains, open/closed status, exact decimal withdraw fees, min withdraw, and contract addresses (or compact summary when `asset` is omitted). |
| `countroom_get_borrow` | `GET /api/v1/borrow` / `/borrow/summary` | `asset`, `venue` | Live spot-margin hourly borrow rates and pool availability (returns per-venue summary when `asset` is omitted). |
| `countroom_get_depegs` | `GET /api/v1/depegs` | `kind` (`spot` \| `perp` \| `chain`), `place`, `asset` | Live stablecoin and pegged-asset depeg tracker across CEX spot/perp and on-chain venues. |
| `countroom_search_instruments` | `GET /api/v1/instruments/search` | `q` (required), `venue`, `market`, `limit` (`<= 100`) | Search listed instruments across 59 venues by ticker, symbol, or venue; returns canonical `<venue>:<market>:<symbol>` keys and price multipliers. |

### MCP Resource

| URI | Description |
| --- | --- |
| `countroom://api-spec` | Machine-readable Markdown summary pointing agents to `https://countroom.org/mcp`, `https://countroom.org/llms-api.txt`, `https://countroom.org/openapi.json`, and Countroom's hard data invariants. |

---

## Hard Data Invariants

Countroom enforces strict market-data integrity; this MCP server preserves every invariant verbatim:

1. **Exact decimal strings:** `Leg.price`, `Leg.qty`, `Leg.closePrice`, `Leg.mark`, `Leg.borrowHourlyRate`, `Leg.borrowPool`, `Leg.maxOrderQty`, `Leg.maxPositionNotional`, `Leg.priceFloor`, `Leg.priceCeiling`, `Depth.bids`/`asks` `[price, qty]` tuples, and withdrawal fees remain exact venue decimal strings. Never parse them with `float64` when computing execution math.
2. **Strict `null` provenance:** Unverified venue fees (`takerFee`, `makerFee`), unknown exit spreads, missing depth fills, or unwatched L2 legs are always `null` — **never coerced to `0`**.
3. **Safety flags & coin identity:** Always inspect `row.flags` and `row.identity?.verdict` (`"same"` \| `"different"` \| `"unknown"`). Passing `cleanOnly: true` on `countroom_get_spreads` or `countroom_get_opportunities` filters out `identity.verdict === "different"` and all 8 blocking flags:
   `stale`, `transfer_blocked`, `coin_mismatch`, `index_gap`, `verify_asset`, `persistent_gap`, `underlying_closed`, `rfq`.
4. **L2 order book timestamps:** `Depth` objects from `countroom_get_books` (`GET /api/v1/books`) carry `recvTs` (collector receive time, Unix ms) and optional `ts` (venue time, Unix ms) — there is no `updatedAt` field. First request for an unwatched pair may return `null` while the isolated per-key watch pool (5 concurrent pairs / 10 instruments, 60s TTL) subscribes.
5. **Authentication hygiene:** `COUNTROOM_API_KEY` is sent exclusively in the `Authorization: Bearer` header — never in URL query parameters (rejected by Countroom with `400 key_in_query`) and never written to stdout or logs.

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `COUNTROOM_API_KEY` | No (optional) | — | Read-only API key (`cr_live_...`) from [https://countroom.org/api](https://countroom.org/api). Omit to use the 3 free public tools. |
| `COUNTROOM_BASE_URL` | No | `https://countroom.org` | Optional REST API origin override (e.g., staging or local proxy). |

---

## Programmatic Usage

You can also embed the client or server factory in custom Node/TypeScript agents:

```ts
import { CountroomClient, isCleanOpportunity } from "@countroom/mcp-server/client";
import { createCountroomMcpServer } from "@countroom/mcp-server/server";

const client = new CountroomClient({ apiKey: process.env.COUNTROOM_API_KEY });
const server = createCountroomMcpServer(client);
```

---

## Documentation & Links

- **Hosted Remote MCP Setup (OAuth 2.1 + Bearer):** [https://countroom.org/mcp](https://countroom.org/mcp)
- **MCP Server Card (public catalog):** [https://countroom.org/.well-known/mcp/server-card.json](https://countroom.org/.well-known/mcp/server-card.json)
- **API Access & Keys:** [https://countroom.org/api](https://countroom.org/api)
- **Python SDK (`countroom`):** [PyPI](https://pypi.org/project/countroom/) · [GitHub](https://github.com/ace-counts/countroom-python)
- **LLM API Specification (incl. `/api/v2/ws` protocol):** [https://countroom.org/llms-api.txt](https://countroom.org/llms-api.txt)
- **OpenAPI 3.1 Schema:** [https://countroom.org/openapi.json](https://countroom.org/openapi.json)
- **Source Code:** [https://github.com/ace-counts/countroom-mcp](https://github.com/ace-counts/countroom-mcp)

## License

MIT © 2026 Countroom / Ace (`ace@countroom.org`)
