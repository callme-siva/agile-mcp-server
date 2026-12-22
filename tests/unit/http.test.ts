import { describe, expect, it } from "vitest";
import http from "node:http";
import path from "node:path";
import { startServer } from "../../src/server.js";

function makeRequest(
  options: http.RequestOptions,
  body?: string
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; data: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          data: Buffer.concat(chunks).toString("utf-8"),
        });
      });
    });

    req.on("error", reject);
    if (body) {
      req.write(body);
    }
    req.end();
  });
}

describe("Streamable HTTP server & Origin security", () => {
  it("rejects foreign Origin with 403 Forbidden", async () => {
    const PORT = 3847;
    const server = (await startServer([
      "--http",
      "--port",
      String(PORT),
      "--root",
      path.resolve(__dirname, "../../data"),
    ])) as http.Server;

    try {
      const res = await makeRequest(
        {
          hostname: "127.0.0.1",
          port: PORT,
          path: "/mcp",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            Origin: "https://evil-attacker.site",
          },
        },
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
          },
        })
      );

      expect(res.statusCode).toBe(403);
      expect(res.data).toContain("foreign origin rejected");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("accepts localhost Origin and returns 200 initialized response", async () => {
    const PORT = 3848;
    const server = (await startServer([
      "--http",
      "--port",
      String(PORT),
      "--root",
      path.resolve(__dirname, "../../data"),
    ])) as http.Server;

    try {
      const res = await makeRequest(
        {
          hostname: "127.0.0.1",
          port: PORT,
          path: "/mcp",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            Origin: `http://127.0.0.1:${PORT}`,
          },
        },
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
          },
        })
      );

      expect(res.statusCode).toBe(200);
      expect(res.data).toContain("agile-mcp-server");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it.each([
    ["foreign Host header", { Host: "evil.example" }, "{}", 403],
    ["body over 5 MB", {}, "a".repeat(6 * 1024 * 1024), 413],
  ])("rejects a %s", async (_name, headers, body, status) => {
    const server = (await startServer(["--http", "--port", "3849", "--root", path.resolve(__dirname, "../../data")])) as http.Server;
    try {
      const res = await makeRequest(
        { hostname: "127.0.0.1", port: 3849, path: "/mcp", method: "POST", headers: { "Content-Type": "application/json", ...headers } },
        body,
      );
      expect(res.statusCode).toBe(status);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
