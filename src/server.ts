#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { formatErrorMessage } from "./messages/index.js";
import { createRegistry } from "./registry.js";

const MAX_BODY_BYTES = 5 * 1024 * 1024;

function isLocalHostname(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function isLocalUrl(value: string): boolean {
  try {
    return isLocalHostname(new URL(value).hostname);
  } catch {
    return false;
  }
}

export function createMcpServer(registry: ReturnType<typeof createRegistry>) {
  const server = new Server(
    {
      name: "agile-mcp-server",
      version: "0.1.0",
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: registry.tools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        outputSchema: t.outputSchema,
      })),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const runRes = registry.run(request.params.name, request.params.arguments ?? {});
    if (runRes.ok) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(runRes.result, null, 2),
          },
        ],
        structuredContent: runRes.result,
        isError: false,
      };
    } else {
      const errorText = formatErrorMessage(runRes.error.code, runRes.error.params);
      return {
        content: [
          {
            type: "text",
            text: errorText,
          },
        ],
        isError: true,
      };
    }
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    return {
      resources: registry.resources.map((r) => ({
        uri: r.uri,
        name: r.name,
        mimeType: r.mimeType,
        description: r.description,
      })),
    };
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const res = registry.resources.find((r) => r.uri === request.params.uri);
    if (!res) {
      throw new Error(`Resource not found: ${request.params.uri}`);
    }
    return {
      contents: [
        {
          uri: res.uri,
          mimeType: res.mimeType ?? "text/plain",
          text: res.text,
        },
      ],
    };
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => {
    return {
      prompts: registry.prompts.map((p) => ({
        name: p.name,
        description: p.description,
      })),
    };
  });

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const prompt = registry.prompts.find((p) => p.name === request.params.name);
    if (!prompt) {
      throw new Error(`Prompt not found: ${request.params.name}`);
    }
    return {
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: prompt.text,
          },
        },
      ],
    };
  });

  return server;
}

export function parseArgs(args: string[]): {
  root: string;
  http: boolean;
  port: number;
} {
  let root = process.cwd();
  let isHttp = false;
  let port = 3000;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--root" && i + 1 < args.length) {
      root = path.resolve(args[i + 1]!);
      i++;
    } else if (arg === "--http") {
      isHttp = true;
    } else if (arg === "--port" && i + 1 < args.length) {
      port = parseInt(args[i + 1]!, 10);
      i++;
    }
  }

  return { root, http: isHttp, port };
}

export async function startServer(cliArgs: string[] = process.argv.slice(2)) {
  const { root, http: isHttp, port } = parseArgs(cliArgs);
  const registry = createRegistry({ root });

  if (isHttp) {
    const httpServer = http.createServer(async (req, res) => {
      const reject = (status: number, message: string) => {
        res.writeHead(status, { "Content-Type": "text/plain", Connection: "close" });
        res.end(message);
      };

      // Host and Origin checks stop web pages from reaching this server through DNS rebinding.
      if (!isLocalUrl(`http://${req.headers.host ?? ""}`)) {
        return reject(403, "Forbidden: foreign host rejected");
      }
      if (req.headers.origin !== undefined && !isLocalUrl(req.headers.origin)) {
        return reject(403, "Forbidden: foreign origin rejected");
      }

      const chunks: Buffer[] = [];
      let received = 0;
      req.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received <= MAX_BODY_BYTES) {
          chunks.push(chunk);
        } else if (!res.headersSent) {
          chunks.length = 0;
          reject(413, "Request body too large");
        }
      });
      req.on("end", async () => {
        if (received > MAX_BODY_BYTES) return;
        const bodyStr = Buffer.concat(chunks).toString("utf-8");
        let parsedBody: unknown = undefined;
        if (bodyStr.trim()) {
          try {
            parsedBody = JSON.parse(bodyStr);
          } catch {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Invalid JSON body" }));
            return;
          }
        }

        try {
          const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: undefined,
          });
          const server = createMcpServer(registry);
          await server.connect(transport);
          await transport.handleRequest(req, res, parsedBody);
        } catch (err: unknown) {
          console.error("Request failed:", err);
          if (!res.headersSent) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Internal server error" }));
          }
        }
      });
    });

    httpServer.listen(port, "127.0.0.1", () => {
      console.error(`agile-mcp-server listening on Streamable HTTP http://127.0.0.1:${port}`);
    });
    return httpServer;
  } else {
    // Stdio transport by default
    const server = createMcpServer(registry);
    const transport = new StdioServerTransport();
    await server.connect(transport);
    return server;
  }
}

/** Compare real paths, so the check also holds for npm bin symlinks and folders with spaces. */
function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  startServer().catch((err) => {
    console.error("Failed to start agile-mcp-server:", err);
    process.exit(1);
  });
}
