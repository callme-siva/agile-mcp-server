import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "0" } } };

function firstReply(entry: string): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", entry, "--root", path.join(ROOT, "data")], { cwd: ROOT });
    let out = "";
    child.stdout.on("data", (d: Buffer) => {
      out += d.toString();
      if (out.includes("\n")) child.kill();
    });
    child.on("close", () => resolve(out));
    child.stdin.on("error", () => {});
    child.stdin.write(`${JSON.stringify(init)}\n`);
  });
}

describe("startup", () => {
  // npm and npx start the server through a symlink; a silent exit here means it never works for users.
  it("starts through a symlink in a folder with a space", async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "mcp-bin-")), "with space");
    mkdirSync(dir);
    const link = path.join(dir, "agile-mcp-server.ts");
    symlinkSync(path.join(ROOT, "src/server.ts"), link);
    expect(await firstReply(link)).toContain('"serverInfo"');
  });
});
