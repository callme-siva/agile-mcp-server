/** JSON Schemas for tool results. tests/unit/output-schemas.test.ts checks them against real results. */
type JsonSchema = Record<string, unknown>;

const num: JsonSchema = { type: "number" };
const nullableNum: JsonSchema = { type: ["number", "null"] };
const str: JsonSchema = { type: "string" };

function obj(properties: Record<string, JsonSchema>, optional: string[] = []): JsonSchema {
  return {
    type: "object",
    properties,
    required: Object.keys(properties).filter((k) => !optional.includes(k)),
    additionalProperties: false,
  };
}

function list(items: JsonSchema): JsonSchema {
  return { type: "array", items };
}

const warnings = list(obj({ code: str, params: { type: "object" } }));

function forecast(value: JsonSchema): JsonSchema {
  return obj({
    at_confidence: obj({ "50": value, "70": value, "85": value, "95": value }),
    trials: num,
    seed: num,
    warnings,
  });
}

const letter = obj({
  status: { type: "string", enum: ["pass", "warn", "fail"] },
  reasons: list(str),
});

const definition = obj({ text: str, source: str });

export const OUTPUT_SCHEMAS: Record<string, JsonSchema> = {
  flow_metrics: obj(
    {
      cycle_time_days: obj({
        p50: nullableNum,
        p70: nullableNum,
        p85: nullableNum,
        p95: nullableNum,
        n: num,
      }),
      lead_time_days: obj({ p50: nullableNum, p85: nullableNum, n: num }),
      throughput_per_week: list(obj({ week_start: str, count: num })),
      wip: num,
      aging: list(obj({ id: str, age_days: num })),
      warnings,
    },
    ["warnings"],
  ),
  aging_risks: obj(
    {
      threshold_days: nullableNum,
      flagged: list(obj({ id: str, age_days: num, evidence: str })),
      warnings,
    },
    ["warnings"],
  ),
  forecast_how_many: forecast(num),
  forecast_when: forecast(nullableNum),
  story_readiness: obj({
    letters: obj({ I: letter, N: letter, V: letter, E: letter, S: letter, T: letter }),
    verdict: { type: "string", enum: ["pass", "warn", "fail"] },
    splits: list(obj({ pattern: str, reason: str })),
  }),
  dora_summary: obj({
    n_deployments: num,
    deployment_frequency_per_week: num,
    change_lead_time_hours_p50: nullableNum,
    change_fail_rate: nullableNum,
    failed_deployment_recovery_hours_p50: nullableNum,
    deployment_rework_rate: nullableNum,
    definitions: obj({
      deployment_frequency: definition,
      change_lead_time: definition,
      change_fail_rate: definition,
      failed_deployment_recovery_time: definition,
      deployment_rework_rate: definition,
    }),
  }),
  littles_law_check: obj({
    expected_cycle_time_days: nullableNum,
    consistent: { type: ["boolean", "null"] },
    ratio: nullableNum,
    explanation: str,
    caveat: str,
  }),
};
