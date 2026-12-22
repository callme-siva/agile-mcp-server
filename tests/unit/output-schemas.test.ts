import path from "node:path";
import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import { createRegistry } from "../../src/registry.js";

const reg = createRegistry({ root: path.resolve(__dirname, "../../data") });
const samples = [5, 6, 4, 7, 5, 6, 3, 8, 5, 6];
const deployment = { deployed_at: "2025-10-02", commit_at: "2025-10-01", failed: true, restored_at: "2025-10-03", unplanned: false };

const cases: [string, object][] = [
  ["flow_metrics", { file: "nexus-bank-items.csv", as_of: "2025-10-01" }],
  ["flow_metrics", { items: [], as_of: "2025-10-01" }],
  ["aging_risks", { file: "nexus-bank-items.csv", as_of: "2025-10-01" }],
  ["aging_risks", { items: [], as_of: "2025-10-01" }],
  ["forecast_how_many", { samples, periods: 4 }],
  ["forecast_when", { samples, n_items: 40 }],
  ["forecast_when", { samples: [0, 0, 0], n_items: 40 }],
  ["story_readiness", { title: "Reset password and manage profile" }],
  ["dora_summary", { deployments: [deployment], period: { from: "2025-10-01", to: "2025-10-31" } }],
  ["dora_summary", { deployments: [], period: { from: "2025-10-01", to: "2025-10-31" } }],
  ["littles_law_check", { wip: 10, throughput_per_day: 2, cycle_time_days: 5 }],
  ["littles_law_check", { wip: 10, throughput_per_day: 0, cycle_time_days: 5 }],
];

describe("declared output schemas", () => {
  it.each(cases)("%s result matches its schema (%j)", (name, input) => {
    const res = reg.run(name, input);
    if (!res.ok) throw new Error(res.error.code);
    const validate = new Ajv().compile(reg.tools.find((t) => t.name === name)!.outputSchema!);
    expect(validate(res.result), JSON.stringify(validate.errors)).toBe(true);
  });
});
