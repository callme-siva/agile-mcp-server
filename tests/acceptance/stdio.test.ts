// Acceptance test: expected values are fixed. Change the code, not the test.
// Speaks raw JSON-RPC to the built server over stdio, as Claude Desktop / Claude Code would.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const ENTRY = path.join(ROOT, "src/server.ts");

type Rpc = { jsonrpc: "2.0"; id?: number; method?: string; result?: any; error?: any };

async function session(messages: object[], cwdRoot: string): Promise<Rpc[]> {
  const child = spawn(process.execPath, ["--import", "tsx", ENTRY, "--root", cwdRoot], { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"] });
  const out: Rpc[] = [];
  let buf = "";
  child.stdout.on("data", (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) out.push(JSON.parse(line) as Rpc);
    }
  });
  for (const m of messages) child.stdin.write(`${JSON.stringify(m)}\n`);
  const expected = messages.filter((m) => "id" in m).length;
  const started = Date.now();
  while (out.length < expected && Date.now() - started < 20_000) await new Promise((r) => setTimeout(r, 50));
  child.kill();
  return out;
}

const init = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "acceptance", version: "0" } } },
  { jsonrpc: "2.0", method: "notifications/initialized" },
];

describe("stdio MCP server", () => {
  const root = mkdtempSync(path.join(tmpdir(), "mcp-stdio-"));
  mkdirSync(path.join(root, "data"));
  writeFileSync(path.join(root, "data", "items.csv"), "id,created,started,done\nA,2026-01-01,2026-01-05,2026-01-12\n");

  it("initialises, lists the seven tools, and calls one", async () => {
    const out = await session(
      [
        ...init,
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "littles_law_check", arguments: { wip: 20, throughput_per_day: 2, cycle_time_days: 11 } } },
      ],
      root,
    );
    const byId = Object.fromEntries(out.map((m) => [m.id, m]));
    expect(byId[1]!.result.serverInfo.name).toMatch(/agile/);
    expect(byId[1]!.result.capabilities.tools).toBeDefined();
    expect(byId[2]!.result.tools.map((t: { name: string }) => t.name)).toContain("forecast_when");
    expect(byId[2]!.result.tools).toHaveLength(7);
    const body = JSON.parse(byId[3]!.result.content[0].text);
    expect(body.expected_cycle_time_days).toBe(10);
    expect(byId[3]!.result.isError).not.toBe(true);
  });

  it("returns a tool error (not a protocol crash) for invalid input and for paths outside the root", async () => {
    const out = await session(
      [
        ...init,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "littles_law_check", arguments: { wip: "x" } } },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "flow_metrics", arguments: { file: "../../etc/passwd", as_of: "2026-01-21" } } },
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "flow_metrics", arguments: { file: "data/items.csv", as_of: "2026-01-21", window_weeks: 2 } } },
      ],
      root,
    );
    const byId = Object.fromEntries(out.map((m) => [m.id, m]));
    expect(byId[2]!.result.isError).toBe(true);
    expect(byId[2]!.result.content[0].text).toMatch(/error\.invalid_input/);
    expect(byId[3]!.result.isError).toBe(true);
    expect(byId[3]!.result.content[0].text).toMatch(/error\.path_outside_root/);
    expect(byId[3]!.result.content[0].text).not.toMatch(/root:x:|\/bin\/(ba)?sh/);
    expect(byId[4]!.result.isError).not.toBe(true);
  });

  it("serves the definitions resource and the prompt templates", async () => {
    const out = await session(
      [
        ...init,
        { jsonrpc: "2.0", id: 2, method: "resources/list" },
        { jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "metrics://definitions" } },
        { jsonrpc: "2.0", id: 4, method: "prompts/list" },
      ],
      root,
    );
    const byId = Object.fromEntries(out.map((m) => [m.id, m]));
    expect(byId[2]!.result.resources.map((r: { uri: string }) => r.uri)).toContain("metrics://definitions");
    expect(byId[3]!.result.contents[0].text.toLowerCase()).toContain("cycle time");
    expect(byId[4]!.result.prompts.map((p: { name: string }) => p.name).sort()).toEqual(["daily-sm-brief", "forecast-for-stakeholders"]);
  });
});
