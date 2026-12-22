// Acceptance test: expected values are fixed. Change the code, not the test.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRegistry } from "../../src/registry";
import { assertInputSize, readLimited, resolveInsideRoot } from "../../src/sandbox";
import { flowMetrics } from "../../src/tools";

function fixtureRoot() {
  const base = mkdtempSync(path.join(tmpdir(), "mcp-"));
  const root = path.join(base, "root");
  const outside = path.join(base, "outside");
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(path.join(root, "items.csv"), "id,created,started,done\nA,2026-01-01,2026-01-05,2026-01-12\nB,2026-01-02,2026-01-06,2026-01-09\n");
  writeFileSync(path.join(outside, "secret.csv"), "id,created,started,done\nS,2026-01-01,2026-01-05,2026-01-12\n");
  symlinkSync(path.join(outside, "secret.csv"), path.join(root, "link.csv"));
  return { base, root, outside };
}

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? "no-code";
  }
  return "no-error";
};

describe("path sandbox", () => {
  const { root, outside } = fixtureRoot();

  it("resolves files inside the root", () => {
    expect(resolveInsideRoot(root, "items.csv")).toBe(path.join(root, "items.csv"));
  });
  it.each(["../outside/secret.csv", "/etc/passwd", "sub/../../outside/secret.csv", "items.csv\0.png"])("rejects %j", (p) => {
    expect(code(() => resolveInsideRoot(root, p))).toBe("error.path_outside_root");
  });
  it("rejects an absolute path to a file outside the root", () => {
    expect(code(() => resolveInsideRoot(root, path.join(outside, "secret.csv")))).toBe("error.path_outside_root");
  });
  it("rejects a symlink inside the root that points outside it", () => {
    expect(code(() => resolveInsideRoot(root, "link.csv"))).toBe("error.path_outside_root");
  });
  it("a root-relative prefix trick does not escape (root vs root-evil)", () => {
    expect(code(() => resolveInsideRoot(root, `../${path.basename(root)}-evil/x.csv`))).toBe("error.path_outside_root");
  });
});

describe("size limits", () => {
  const { root } = fixtureRoot();
  it("a file over the limit is refused before it is read", () => {
    expect(code(() => readLimited(path.join(root, "items.csv"), 10))).toBe("error.file_too_large");
    expect(readLimited(path.join(root, "items.csv"), 10_000)).toContain("id,created");
  });
  it("tool inputs have a size cap: too many items or too much text", () => {
    expect(code(() => assertInputSize({ items: new Array(10_001).fill({}) }))).toBe("error.input_too_large");
    expect(code(() => assertInputSize({ story: { title: "x".repeat(20_001) } }))).toBe("error.input_too_large");
    expect(code(() => assertInputSize({ items: new Array(10_000).fill({}) }))).toBe("no-error");
  });
});

describe("tool registry", () => {
  const { root } = fixtureRoot();
  const reg = createRegistry({ root });

  it("exposes exactly the seven documented tools, each described", () => {
    expect(reg.tools.map((t) => t.name).sort()).toEqual(
      ["aging_risks", "dora_summary", "flow_metrics", "forecast_how_many", "forecast_when", "littles_law_check", "story_readiness"].sort(),
    );
    for (const t of reg.tools) {
      expect(t.description.length, t.name).toBeGreaterThan(30);
      expect(t.inputSchema, t.name).toMatchObject({ type: "object" });
    }
  });

  it("runs a tool and returns the same answer as calling the function directly", () => {
    const items = [{ id: "A", created: "2026-01-01", started: "2026-01-05", done: "2026-01-12" }];
    const viaRegistry = reg.run("flow_metrics", { items, as_of: "2026-01-21", window_weeks: 2 });
    expect(viaRegistry).toEqual({ ok: true, result: flowMetrics({ items, as_of: "2026-01-21", window_weeks: 2 }) });
  });

  it("reads items from a file inside the root", () => {
    const r = reg.run("flow_metrics", { file: "items.csv", as_of: "2026-01-21", window_weeks: 2 });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.result as { cycle_time_days: { n: number } }).cycle_time_days.n).toBe(2);
  });

  it("a file outside the root fails safely with a code, not a stack trace or the file's contents", () => {
    for (const file of ["../outside/secret.csv", "link.csv", "/etc/passwd"]) {
      const r = reg.run("flow_metrics", { file, as_of: "2026-01-21" });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe("error.path_outside_root");
        expect(JSON.stringify(r.error)).not.toContain("S,2026");
      }
    }
  });

  it("invalid input is rejected with the field paths", () => {
    const r = reg.run("littles_law_check", { wip: "twenty", throughput_per_day: 2 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("error.invalid_input");
      expect(r.error.params.tool).toBe("littles_law_check");
      expect(JSON.stringify(r.error.params.issues)).toMatch(/wip/);
      expect(JSON.stringify(r.error.params.issues)).toMatch(/cycle_time_days/);
    }
  });

  it("unknown tools and unknown extra properties are rejected", () => {
    const u = reg.run("delete_everything", {});
    expect(u).toMatchObject({ ok: false, error: { code: "error.unknown_tool" } });
    const extra = reg.run("littles_law_check", { wip: 1, throughput_per_day: 1, cycle_time_days: 1, shell: "rm -rf /" });
    expect(extra).toMatchObject({ ok: false, error: { code: "error.invalid_input" } });
  });

  it("resources include metric definitions that name every metric the tools return", () => {
    const defs = reg.resources.find((r) => r.uri === "metrics://definitions");
    expect(defs).toBeDefined();
    for (const term of ["cycle time", "throughput", "WIP", "aging", "change fail rate", "deployment frequency", "Little's Law"]) {
      expect(defs!.text.toLowerCase(), term).toContain(term.toLowerCase());
    }
  });

  it("ships the two prompt templates, which call the tools by name", () => {
    expect(reg.prompts.map((p) => p.name).sort()).toEqual(["daily-sm-brief", "forecast-for-stakeholders"]);
    expect(reg.prompts.find((p) => p.name === "forecast-for-stakeholders")!.text).toMatch(/forecast_when|forecast_how_many/);
  });

  it("the tools, sandbox and registry make no network calls and spawn nothing", () => {
    const walk = (p: string): string[] => (statSync(p).isDirectory() ? readdirSync(p).flatMap((n) => walk(path.join(p, n))) : [p]);
    const srcDir = path.resolve(__dirname, "../../src");
    const files = readdirSync(srcDir)
      .filter((n) => /^(tools|sandbox|registry)/.test(n))
      .flatMap((n) => walk(path.join(srcDir, n)))
      .filter((f) => /\.(ts|js)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const src = files.map((f) => readFileSync(f, "utf-8")).join("\n");
    for (const banned of ["node:http", "node:https", "node:net", "fetch(", "child_process"]) expect(src, banned).not.toContain(banned);
  });
});
