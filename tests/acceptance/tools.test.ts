// Acceptance test: expected values are fixed. Change the code, not the test.
// Every expected value is calculated by hand.
import { describe, expect, it } from "vitest";
import { agingRisks, doraSummary, flowMetrics, forecastHowMany, forecastWhen, littlesLawCheck, parseItemsCsv } from "../../src/tools";

const ITEMS = [
  { id: "A", created: "2026-01-01", started: "2026-01-05", done: "2026-01-12" },
  { id: "B", created: "2026-01-02", started: "2026-01-06", done: "2026-01-09" },
  { id: "C", created: "2026-01-03", started: "2026-01-07", done: "2026-01-20" },
  { id: "D", created: "2026-01-04", started: "2026-01-10", done: null },
  { id: "E", created: "2026-01-05", started: null, done: null },
  { id: "F", created: "2026-01-06", started: "2026-01-18", done: null },
];

describe("flowMetrics", () => {
  const r = flowMetrics({ items: ITEMS, as_of: "2026-01-21", window_weeks: 3 });

  it("cycle time percentiles are nearest-rank over finished items", () => {
    // cycle times 7, 3, 13 -> sorted [3, 7, 13]
    expect(r.cycle_time_days).toEqual({ p50: 7, p70: 13, p85: 13, p95: 13, n: 3 });
  });
  it("lead time is created to done", () => {
    // 11, 7, 17 -> sorted [7, 11, 17]
    expect(r.lead_time_days).toEqual({ p50: 11, p85: 17, n: 3 });
  });
  it("throughput counts items done per Monday-start week, zeros included, oldest first", () => {
    expect(r.throughput_per_week).toEqual([
      { week_start: "2026-01-05", count: 1 },
      { week_start: "2026-01-12", count: 1 },
      { week_start: "2026-01-19", count: 1 },
    ]);
  });
  it("WIP is items started on or before as_of and not done by it", () => {
    expect(r.wip).toBe(2); // D and F; E never started
  });
  it("aging lists in-progress items by age in calendar days, oldest first", () => {
    expect(r.aging).toEqual([{ id: "D", age_days: 11 }, { id: "F", age_days: 3 }]);
  });
  it("an empty input gives nulls and zeros, never invented numbers", () => {
    const e = flowMetrics({ items: [], as_of: "2026-01-21", window_weeks: 2 });
    expect(e.cycle_time_days).toEqual({ p50: null, p70: null, p85: null, p95: null, n: 0 });
    expect(e.wip).toBe(0);
    expect(e.throughput_per_week.map((w) => w.count)).toEqual([0, 0]);
  });
  it("items finished after as_of are in progress at as_of", () => {
    const x = flowMetrics({ items: [{ id: "Z", created: "2026-01-01", started: "2026-01-05", done: "2026-02-01" }], as_of: "2026-01-21", window_weeks: 1 });
    expect(x.wip).toBe(1);
    expect(x.cycle_time_days.n).toBe(0);
  });
});

describe("agingRisks", () => {
  const history = [2, 3, 4, 5, 10]; // p85 = 10
  it("flags in-progress items strictly older than the p85 of history, with evidence", () => {
    const r = agingRisks({
      items: [
        { id: "A", started: "2026-06-10", done: null },
        { id: "B", started: "2026-06-11", done: null },
        { id: "C", started: null, done: null },
        { id: "D", started: "2026-06-01", done: "2026-06-05" },
      ],
      as_of: "2026-06-21",
      history_cycle_days: history,
    });
    expect(r.threshold_days).toBe(10);
    expect(r.flagged).toHaveLength(1);
    expect(r.flagged[0]).toMatchObject({ id: "A", age_days: 11 });
    expect(r.flagged[0]!.evidence).toMatch(/11/);
    expect(r.flagged[0]!.evidence).toMatch(/10/);
  });
  it("an item finished after as_of was still in progress at as_of", () => {
    const r = agingRisks({ items: [{ id: "L", started: "2026-06-01", done: "2026-07-30" }], as_of: "2026-06-21", history_cycle_days: history });
    expect(r.flagged.map((f) => f.id)).toEqual(["L"]); // age 20 > 10
  });
  it("without any history there is no threshold and nothing is flagged", () => {
    const r = agingRisks({ items: [{ id: "A", started: "2026-01-01", done: null }], as_of: "2026-06-21", history_cycle_days: [] });
    expect(r).toMatchObject({ threshold_days: null, flagged: [] });
  });
  it("history defaults to the finished items in the input", () => {
    const items = [
      ...[2, 3, 4, 5, 10].map((d, i) => ({ id: `h${i}`, started: "2026-06-01", done: `2026-06-${String(1 + d).padStart(2, "0")}` })),
      { id: "old", started: "2026-06-05", done: null },
    ];
    expect(agingRisks({ items, as_of: "2026-06-21" }).flagged.map((f) => f.id)).toEqual(["old"]); // age 16 > 10
  });
});

describe("forecasts (seeded bootstrap Monte Carlo)", () => {
  const flat = Array(12).fill(5);
  it("constant throughput gives exact answers", () => {
    expect(forecastHowMany({ samples: flat, periods: 4, trials: 500, seed: 1 }).at_confidence).toEqual({ "50": 20, "70": 20, "85": 20, "95": 20 });
    expect(forecastWhen({ samples: flat, n_items: 40, trials: 500, seed: 1 }).at_confidence).toEqual({ "50": 8, "70": 8, "85": 8, "95": 8 });
    expect(forecastWhen({ samples: flat, n_items: 41, trials: 500, seed: 1 }).at_confidence["85"]).toBe(9);
  });
  const varied = [3, 7, 4, 9, 2, 6, 5, 8, 3, 10, 4, 6];
  it("the same seed gives the same result", () => {
    expect(forecastWhen({ samples: varied, n_items: 60, trials: 1000, seed: 42 })).toEqual(forecastWhen({ samples: varied, n_items: 60, trials: 1000, seed: 42 }));
  });
  it("percentiles are ordered: how-many never rises, when never falls, with confidence", () => {
    const h = forecastHowMany({ samples: varied, periods: 6, trials: 2000, seed: 7 }).at_confidence;
    expect(h["50"]! >= h["70"]! && h["70"]! >= h["85"]! && h["85"]! >= h["95"]!).toBe(true);
    const w = forecastWhen({ samples: varied, n_items: 60, trials: 2000, seed: 7 }).at_confidence;
    expect(w["50"]! <= w["70"]! && w["70"]! <= w["85"]! && w["85"]! <= w["95"]!).toBe(true);
  });
  it("defaults to 10000 trials and reports the seed it used", () => {
    const r = forecastHowMany({ samples: flat, periods: 2 });
    expect(r.trials).toBe(10_000);
    expect(typeof r.seed).toBe("number");
  });
  it("all-zero throughput never finishes: null percentiles and a warning, not a number", () => {
    const r = forecastWhen({ samples: Array(12).fill(0), n_items: 5, trials: 100, seed: 1 });
    expect(r.at_confidence).toEqual({ "50": null, "70": null, "85": null, "95": null });
    expect(r.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["unfinished", "zero_streak"]));
  });
  it("data warnings: low data, zero streaks and trends, in that order", () => {
    const codes = (s: number[]) => forecastHowMany({ samples: s, periods: 2, trials: 50, seed: 1 }).warnings.map((w) => w.code);
    expect(codes(Array(8).fill(5))).toEqual(["low_data"]);
    expect(codes([0, 0, 0, 5, 5, 5, 5, 5, 5, 0, 0, 0])).toEqual(["zero_streak"]);
    expect(codes([4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5])).toEqual(["trend"]); // exactly +25%
    expect(codes([5, 5, 0, 0, 5, 5, 5, 5, 0, 0, 5, 5])).toEqual([]);
    expect(codes([0, 0, 0, 0, 0, 0, 2, 2])).toEqual(["low_data", "zero_streak", "trend"]);
  });
  it("invalid input is rejected", () => {
    expect(() => forecastHowMany({ samples: [], periods: 2 })).toThrow();
    expect(() => forecastWhen({ samples: [1], n_items: 0 })).toThrow();
    expect(() => forecastHowMany({ samples: [1, -1], periods: 2 })).toThrow();
  });
});

describe("doraSummary", () => {
  const deployments = [
    { id: "d1", deployed_at: "2026-01-06T10:00:00Z", commit_at: "2026-01-06T08:00:00Z", failed: false, restored_at: null, unplanned: false },
    { id: "d2", deployed_at: "2026-01-08T12:00:00Z", commit_at: "2026-01-07T12:00:00Z", failed: true, restored_at: "2026-01-08T14:00:00Z", unplanned: false },
    { id: "d3", deployed_at: "2026-01-12T09:00:00Z", commit_at: "2026-01-12T05:00:00Z", failed: false, restored_at: null, unplanned: true },
    { id: "d4", deployed_at: "2026-01-15T16:00:00Z", commit_at: "2026-01-14T16:00:00Z", failed: true, restored_at: "2026-01-16T04:00:00Z", unplanned: true },
  ];
  const period = { from: "2026-01-05", to: "2026-01-18" }; // 14 days inclusive = 2 weeks
  const r = doraSummary({ deployments, period });

  it("deployment frequency is deployments per week over the inclusive period", () => {
    expect(r.n_deployments).toBe(4);
    expect(r.deployment_frequency_per_week).toBe(2);
  });
  it("change lead time is the median (nearest-rank p50) hours from commit to deployment", () => {
    expect(r.change_lead_time_hours_p50).toBe(4); // [2, 4, 24, 24]
  });
  it("change fail rate is failed / total", () => expect(r.change_fail_rate).toBe(0.5));
  it("failed deployment recovery time is the median hours from failed deployment to restore", () => {
    expect(r.failed_deployment_recovery_hours_p50).toBe(2); // [2, 12]
  });
  it("deployment rework rate is unplanned / total", () => expect(r.deployment_rework_rate).toBe(0.5));
  it("every metric carries a definition and a dora.dev link", () => {
    for (const key of ["deployment_frequency", "change_lead_time", "change_fail_rate", "failed_deployment_recovery_time", "deployment_rework_rate"]) {
      expect(r.definitions[key]?.text.length, key).toBeGreaterThan(20);
      expect(r.definitions[key]?.source, key).toMatch(/^https:\/\/dora\.dev/);
    }
  });
  it("no deployments gives nulls, never 0%", () => {
    const e = doraSummary({ deployments: [], period });
    expect(e).toMatchObject({ n_deployments: 0, deployment_frequency_per_week: 0, change_lead_time_hours_p50: null, change_fail_rate: null, failed_deployment_recovery_hours_p50: null, deployment_rework_rate: null });
  });
  it("deployments outside the period are ignored", () => {
    const x = doraSummary({ deployments: [...deployments, { id: "late", deployed_at: "2026-02-01T00:00:00Z", failed: true, restored_at: null, unplanned: true }], period });
    expect(x.n_deployments).toBe(4);
  });
});

describe("littlesLawCheck", () => {
  it("expected cycle time is WIP / throughput per day; within tolerance is consistent", () => {
    const ok = littlesLawCheck({ wip: 20, throughput_per_day: 2, cycle_time_days: 11 });
    expect(ok.expected_cycle_time_days).toBe(10);
    expect(ok.consistent).toBe(true);
    expect(ok.ratio).toBeCloseTo(1.1, 10);
  });
  it("outside the tolerance (default 20%) is inconsistent and says so", () => {
    const bad = littlesLawCheck({ wip: 20, throughput_per_day: 2, cycle_time_days: 14 });
    expect(bad.consistent).toBe(false);
    expect(bad.explanation.length).toBeGreaterThan(20);
    expect(littlesLawCheck({ wip: 20, throughput_per_day: 2, cycle_time_days: 14, tolerance: 0.5 }).consistent).toBe(true);
  });
  it("exactly at the tolerance is consistent", () => {
    expect(littlesLawCheck({ wip: 20, throughput_per_day: 2, cycle_time_days: 12 }).consistent).toBe(true); // +20%
  });
  it("zero throughput gives no expectation, not a number", () => {
    expect(littlesLawCheck({ wip: 20, throughput_per_day: 0, cycle_time_days: 11 })).toMatchObject({ expected_cycle_time_days: null, consistent: null });
  });
  it("always carries the caveat that the law holds for a stable system", () => {
    expect(littlesLawCheck({ wip: 1, throughput_per_day: 1, cycle_time_days: 1 }).caveat).toMatch(/stable/i);
  });
});

describe("parseItemsCsv", () => {
  it("reads id, created, started, done (any column order, any case), skipping unreadable rows", () => {
    const csv = "Done,ID,Created,Started\n2026-01-12,A,2026-01-01,2026-01-05\n,B,2026-01-02,2026-01-06\nnot-a-date,C,2026-01-03,2026-01-07\n";
    const r = parseItemsCsv(csv);
    expect(r.items).toEqual([
      { id: "A", created: "2026-01-01", started: "2026-01-05", done: "2026-01-12" },
      { id: "B", created: "2026-01-02", started: "2026-01-06", done: null },
    ]);
    expect(r.skipped).toBe(1);
  });
  it("a file without an id column is rejected", () => {
    expect(() => parseItemsCsv("a,b\n1,2\n")).toThrow();
  });
});
