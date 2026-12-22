import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const ENTRY = path.join(ROOT, "src/server.ts");

type Rpc = { jsonrpc: "2.0"; id?: number; method?: string; result?: any; error?: any };

async function runInspector() {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", ENTRY, "--root", path.join(ROOT, "data")],
    { cwd: ROOT, stdio: ["pipe", "pipe", "inherit"] }
  );

  const out: Rpc[] = [];
  let buf = "";

  child.stdout.on("data", (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) {
        try {
          out.push(JSON.parse(line) as Rpc);
        } catch {
          // ignore non-json line
        }
      }
    }
  });

  const send = (msg: object) => {
    child.stdin.write(JSON.stringify(msg) + "\n");
  };

  const waitMsg = async (id: number): Promise<Rpc> => {
    const start = Date.now();
    while (Date.now() - start < 10000) {
      const found = out.find((m) => m.id === id);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`Timeout waiting for message id ${id}`);
  };

  // 1. Initialize
  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "mcp-inspector", version: "1.0.0" },
    },
  });
  await waitMsg(1);
  send({ jsonrpc: "2.0", method: "notifications/initialized" });

  // 2. tools/list
  console.log("=== MCP Inspector: tools/list ===");
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const toolsListRes = await waitMsg(2);
  console.log(JSON.stringify(toolsListRes.result, null, 2));

  // 3. Call each tool
  const calls = [
    {
      name: "flow_metrics",
      args: { file: "nexus-bank-items.csv", as_of: "2025-11-01", window_weeks: 4 },
    },
    {
      name: "aging_risks",
      args: { file: "nexus-bank-items.csv", as_of: "2025-11-01" },
    },
    {
      name: "forecast_how_many",
      args: { samples: [5, 6, 4, 7, 5, 8, 3, 6, 7, 5, 6, 7], periods: 4, trials: 1000, seed: 42 },
    },
    {
      name: "forecast_when",
      args: { samples: [5, 6, 4, 7, 5, 8, 3, 6, 7, 5, 6, 7], n_items: 30, trials: 1000, seed: 42 },
    },
    {
      name: "story_readiness",
      args: {
        story: {
          title: "Filter transaction history by date",
          description: "As an account holder I want to filter my transaction history by date range so that I can reconcile my expenses.",
          acceptance_criteria: [
            "Given a start and end date, when applied, then only transactions in the range are shown",
            "An invalid range displays an error message within 1 second",
          ],
          links: [],
        },
      },
    },
    {
      name: "dora_summary",
      args: {
        deployments: [
          { deployed_at: "2025-10-01T10:00:00Z", commit_at: "2025-10-01T08:00:00Z", failed: false, unplanned: false },
          { deployed_at: "2025-10-08T14:00:00Z", commit_at: "2025-10-07T12:00:00Z", failed: true, restored_at: "2025-10-08T16:00:00Z", unplanned: false },
          { deployed_at: "2025-10-15T11:00:00Z", commit_at: "2025-10-15T09:00:00Z", failed: false, unplanned: true },
        ],
        period: { from: "2025-10-01", to: "2025-10-21" },
      },
    },
    {
      name: "littles_law_check",
      args: { wip: 15, throughput_per_day: 1.5, cycle_time_days: 10.5, tolerance: 0.2 },
    },
  ];

  let id = 10;
  for (const c of calls) {
    console.log(`\n=== MCP Inspector: tools/call [${c.name}] ===`);
    send({ jsonrpc: "2.0", id, method: "tools/call", params: { name: c.name, arguments: c.args } });
    const callRes = await waitMsg(id);
    console.log(JSON.stringify(callRes.result, null, 2));
    id++;
  }

  child.kill();
}

runInspector().catch((e) => {
  console.error(e);
  process.exit(1);
});
