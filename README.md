# Agile MCP Server

An MCP server that gives Claude, Cursor and other AI assistants reliable Agile delivery metrics: flow, forecasts, story readiness and DORA.

[![CI](https://github.com/callme-siva/agile-mcp-server/actions/workflows/ci.yml/badge.svg)](https://github.com/callme-siva/agile-mcp-server/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

## The problem

Ask an AI assistant "when will we finish these 40 items?" and it will often do the maths itself, give a confident answer, and give a different one tomorrow.

This server moves the maths into tested code. The assistant asks the question and explains the result. The numbers come from seven fixed tools, so the same input always gives the same answer.

## What you can ask

| Question | Tool | Real result on the sample data |
|---|---|---|
| "When will 40 items be done? Our last 12 weeks: 5, 6, 4, 7, 5, 6, 3, 8, 5, 6, 4, 7" | `forecast_when` | 8 weeks at 85% confidence, 9 weeks at 95% |
| "How much can we finish in 4 weeks?" (same history) | `forecast_how_many` | At least 19 items at 85% confidence |
| "Which open items in nexus-bank-items.csv are aging, as of 2025-10-01?" | `aging_risks` | NEX-093 is 114 days old; 85% of finished items took 12 days or less |
| "Is this story ready: Filter transaction history by date?" | `story_readiness` | Not ready: no user benefit and no acceptance criteria |

## Quick start

You need Node.js 22 or later and [pnpm](https://pnpm.io). The package is not on npm yet, so run it from source:

```bash
git clone https://github.com/callme-siva/agile-mcp-server.git
cd agile-mcp-server
pnpm install
pnpm build
```

**Claude Code**

```bash
claude mcp add agile-metrics -- node "$PWD/dist/server.js" --root "$PWD/data"
```

**Claude Desktop, Cursor and other clients**: add this to the client's MCP configuration file, with your own paths.

```json
{
  "mcpServers": {
    "agile-metrics": {
      "command": "node",
      "args": ["/path/to/agile-mcp-server/dist/server.js", "--root", "/path/to/agile-mcp-server/data"]
    }
  }
}
```

To use your own data, point `--root` at a folder with your CSV files. The assistant can read every `.csv` and `.json` file directly in that folder and in its `data` subfolder, so use a dedicated folder.

CSV format, with ISO dates and empty cells for steps that have not happened yet:

```csv
id,created,started,done
APP-1,2025-09-01,2025-09-03,2025-09-10
APP-2,2025-09-02,2025-09-08,
```

## Tools

| Tool | What it returns |
|---|---|
| `flow_metrics` | Cycle time and lead time percentiles, weekly throughput, work in progress, item age |
| `aging_risks` | Open items older than the 85th percentile of past cycle times, with the evidence |
| `forecast_how_many` | Monte Carlo forecast: how many items fit in a number of periods |
| `forecast_when` | Monte Carlo forecast: how many periods a number of items needs |
| `story_readiness` | INVEST check with reasons, and ideas for splitting the story |
| `dora_summary` | The five DORA software delivery metrics for a period |
| `littles_law_check` | Whether work in progress, throughput and cycle time agree with each other |

It also offers a `metrics://definitions` resource and two ready-made prompts: `daily-sm-brief` and `forecast-for-stakeholders`.

## How it works

```mermaid
flowchart LR
    A[AI assistant] -->|MCP: stdio or local HTTP| B[server.ts]
    B --> C[registry.ts<br/>checks every input]
    C --> D[sandbox.ts<br/>files inside --root only]
    C --> E[tools.ts<br/>pure calculations]
```

There is no AI model, API key or outbound network call inside the server. More in [Architecture](docs/ARCHITECTURE.md) and the [decision records](docs/adr).

## Safety

- Files are read only from the `--root` folder. Path tricks and symlinks that lead outside it are refused.
- Files and request bodies are limited to 5 MB, and simulations have fixed upper limits.
- HTTP mode (`pnpm start --http --port 3000 --root ./data`) listens on `127.0.0.1` only and refuses foreign `Host` and `Origin` headers. It has no login, so any program on your machine can call it.

Details: [Security](docs/SECURITY.md).

## Tests

```bash
pnpm lint && pnpm typecheck && pnpm test
```

The suite checks hand-calculated metric values, 25 story examples, file sandbox attacks, HTTP protection, declared output formats, and real client sessions over stdio.

## Limits

- Forecasts assume the near future looks like your past data. The tools warn about small samples, long gaps and trends.
- `story_readiness` uses fixed English word rules. It starts a conversation; it does not replace one.
- The metrics describe a team's system of work. Do not use them to rate individuals.
- All sample data is synthetic. The companies are fictional.

Full list: [Limitations](docs/LIMITATIONS.md).

## Author and licence

Built by **Sivakumar Periasamy** ([@callme-siva](https://github.com/callme-siva)), an Agile Coach who builds AI tools for delivery teams.

[MIT](LICENSE) © 2026 Sivakumar Periasamy
