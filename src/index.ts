#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CountroomClient } from "./client.js";
import { createCountroomMcpServer } from "./server.js";

export {
  BLOCKING_FLAGS,
  CountroomApiError,
  CountroomClient,
  DEFAULT_BASE_URL,
  isCleanOpportunity,
} from "./client.js";
export type * from "./client.js";
export {
  API_SPEC_RESOURCE_URI,
  createCountroomMcpServer,
  SERVER_NAME,
  SERVER_VERSION,
} from "./server.js";

export async function startStdioServer(): Promise<void> {
  const client = new CountroomClient({
    apiKey: process.env.COUNTROOM_API_KEY,
    baseUrl: process.env.COUNTROOM_BASE_URL,
  });

  const server = createCountroomMcpServer(client);
  const transport = new StdioServerTransport();

  const shutdown = async (): Promise<void> => {
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });

  await server.connect(transport);
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  startStdioServer().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[countroom-mcp] Fatal startup error: ${message}\n`);
    process.exit(1);
  });
}
