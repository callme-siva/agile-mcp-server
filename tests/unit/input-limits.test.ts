import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRegistry } from "../../src/registry.js";

const base = mkdtempSync(path.join(tmpdir(), "mcp-limits-"));
const root = path.join(base, "root");
mkdirSync(root);
writeFileSync(path.join(base, "outside.json"), '{"private":true}');
symlinkSync(path.join(base, "outside.json"), path.join(root, "link.json"));
writeFileSync(path.join(root, "big.json"), "x".repeat(2_000));
writeFileSync(path.join(root, "items.csv"), "id,created,started,done\nA,2025-01-01,2025-01-02,2025-01-05\nB,not-a-date,2025-01-02,\n");
const reg = createRegistry({ root, maxFileBytes: 1_000 });

describe("input limits", () => {
  it.each([
    ["forecast_when", { samples: [1], n_items: 5, trials: 1e12 }, "trials"],
    ["forecast_how_many", { samples: [1], periods: 1e9 }, "periods"],
    ["forecast_how_many", { samples: [], periods: 4 }, "samples"],
    ["flow_metrics", { items: [], as_of: "yesterday" }, "as_of"],
    ["flow_metrics", { items: [{ id: "A", started: "soon" }], as_of: "2025-10-01" }, "items.0.started"],
    ["littles_law_check", { wip: 0, throughput_per_day: 1, cycle_time_days: 1 }, "wip"],
  ])("%s names the bad field: %j", (name, input, field) => {
    const res = reg.run(name, input);
    expect(res).toMatchObject({ ok: false, error: { code: "error.invalid_input" } });
    if (!res.ok) expect(res.error.params.fields).toBe(field);
  });

  it("reports CSV rows that were left out", () => {
    const res = reg.run("flow_metrics", { file: "items.csv", as_of: "2025-02-01" });
    expect(res).toMatchObject({ ok: true, result: { warnings: [{ code: "rows_skipped", params: { skipped: 1 } }] } });
  });

  it("lists datasets only when they are inside root and within the size limit", () => {
    const names = reg.resources.map((r) => r.name);
    expect(names).toContain("items.csv");
    expect(names).not.toContain("link.json");
    expect(names).not.toContain("big.json");
  });
});
