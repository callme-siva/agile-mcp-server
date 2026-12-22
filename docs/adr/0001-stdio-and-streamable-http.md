# ADR 0001: Support Dual Transports — Stdio and Streamable HTTP

## Status
Accepted

## Context
Model Context Protocol (MCP) clients connect to servers using different transports depending on the deployment environment:
1. Local desktop clients (Claude Desktop, Claude Code, Cursor) spawn the server process as a child process and communicate over standard input and standard output (`stdio`).
2. Remote, containerized, or browser-assisted development workflows require network endpoints. Historically, MCP used HTTP + Server-Sent Events (SSE). The latest official MCP specification recommends Streamable HTTP for remote servers.

## Decision
We implement both transports within a unified entrypoint (`src/server.ts`):
- **stdio (default)**: Uses `StdioServerTransport` from `@modelcontextprotocol/sdk/server/stdio.js`. All diagnostics and operational logs are routed strictly to `stderr` (`console.error`), preserving `stdout` exclusively for JSON-RPC messages.
- **Streamable HTTP (`--http --port N`)**: Uses `StreamableHTTPServerTransport` from `@modelcontextprotocol/sdk/server/streamableHttp.js`. Bound strictly to `127.0.0.1` with protection against DNS rebinding (foreign `Host` and `Origin` headers get 403 Forbidden).

## Consequences
- Single binary/entrypoint serves both local command-line / desktop setups and network-accessible services.
- Clean separation between JSON-RPC stdout communication and diagnostics stderr.
- Security enforcement for the HTTP interface prevents malicious websites from abusing the local server via browser fetch.
