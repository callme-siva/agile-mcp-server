# Architecture

| File | Job |
|---|---|
| `src/server.ts` | MCP protocol over stdio (default) or local HTTP. No calculations. |
| `src/registry.ts` | Lists tools, resources and prompts. Validates input with zod and runs the right tool. |
| `src/sandbox.ts` | Keeps file access inside `--root` and enforces size limits. |
| `src/tools.ts` | Pure functions for every metric. No network or file access. |
| `src/output-schemas.ts` | The declared result format of each tool. |
| `src/messages/en.json` | All error and warning texts. |

## What happens in a tool call

1. The registry checks total input size, then the exact fields, types and limits.
2. If the call names a file, the sandbox resolves the real path and reads it only if it is inside `--root`.
3. A pure function calculates the result.
4. The server returns it as text and as structured content that matches the declared schema. Errors come back as a code, an explanation and a next step.

## Why the calculations are not done by AI

A language model can explain a forecast well but should not be the thing that calculates it. Here the calculation can be tested, repeated and audited. The assistant adds the conversation around it.

## Decisions

- [0001: stdio and Streamable HTTP](adr/0001-stdio-and-streamable-http.md)
- [0002: rule-based INVEST checks](adr/0002-deterministic-invest-rules.md)
- [0003: seeded random numbers for forecasts](adr/0003-seeded-mulberry32-bootstrap-prng.md)
