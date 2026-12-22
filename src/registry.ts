import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  agingRisks,
  doraSummary,
  flowMetrics,
  forecastHowMany,
  forecastWhen,
  littlesLawCheck,
  parseItemsCsv,
  storyReadiness,
  suggestSplits,
} from "./tools.js";
import { OUTPUT_SCHEMAS } from "./output-schemas.js";
import { assertInputSize, McpToolError, readLimited, resolveInsideRoot } from "./sandbox.js";

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

export interface ResourceDefinition {
  uri: string;
  name: string;
  mimeType?: string;
  description?: string;
  text: string;
}

export interface PromptDefinition {
  name: string;
  description?: string;
  text: string;
}

export type RunResult =
  | { ok: true; result: unknown }
  | { ok: false; error: { code: string; params: Record<string, unknown> } };

export interface RegistryOptions {
  root: string;
  maxFileBytes?: number;
}

const LIMITS = { trials: 100_000, periods: 1_000, weeks: 260 };

const isoDate = z
  .string()
  .refine((v) => /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v)), {
    message: "Must be an ISO date such as 2025-10-01",
  });
const throughputSamples = z.array(z.number().nonnegative()).min(1);

const itemSchema = z
  .object({
    id: z.string(),
    created: isoDate.nullable().optional(),
    started: isoDate.nullable().optional(),
    done: isoDate.nullable().optional(),
  })
  .strict();

const flowMetricsSchema = z
  .object({
    items: z.array(itemSchema).optional(),
    file: z.string().optional(),
    as_of: isoDate,
    window_weeks: z.number().int().positive().max(LIMITS.weeks).optional(),
  })
  .strict()
  .refine((d) => Boolean(d.items || d.file), {
    message: "Either items or file must be provided",
    path: ["items"],
  });

const agingRisksSchema = z
  .object({
    items: z.array(itemSchema).optional(),
    file: z.string().optional(),
    as_of: isoDate,
    history_cycle_days: z.array(z.number()).optional(),
  })
  .strict()
  .refine((d) => Boolean(d.items || d.file), {
    message: "Either items or file must be provided",
    path: ["items"],
  });

const forecastHowManySchema = z
  .object({
    samples: throughputSamples,
    periods: z.number().int().positive().max(LIMITS.periods),
    trials: z.number().int().positive().max(LIMITS.trials).optional(),
    seed: z.number().int().optional(),
  })
  .strict();

const forecastWhenSchema = z
  .object({
    samples: throughputSamples,
    n_items: z.number().int().positive(),
    trials: z.number().int().positive().max(LIMITS.trials).optional(),
    seed: z.number().int().optional(),
    max_periods: z.number().int().positive().max(LIMITS.periods).optional(),
  })
  .strict();

const storyObjectSchema = z
  .object({
    title: z.string().optional(),
    description: z.string().optional(),
    acceptance_criteria: z.array(z.string()).optional(),
    links: z
      .array(
        z
          .object({
            type: z.string(),
            target: z.string(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

const storyReadinessSchema = z
  .object({
    story: storyObjectSchema.optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    acceptance_criteria: z.array(z.string()).optional(),
    links: z
      .array(
        z
          .object({
            type: z.string(),
            target: z.string(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

const deploymentSchema = z
  .object({
    id: z.string().optional(),
    deployed_at: isoDate,
    commit_at: isoDate.optional(),
    failed: z.boolean(),
    restored_at: isoDate.nullable().optional(),
    unplanned: z.boolean(),
  })
  .strict();

const doraSummarySchema = z
  .object({
    deployments: z.array(deploymentSchema),
    period: z
      .object({
        from: isoDate,
        to: isoDate,
      })
      .strict(),
  })
  .strict();

const littlesLawCheckSchema = z
  .object({
    wip: z.number().positive(),
    throughput_per_day: z.number().nonnegative(),
    cycle_time_days: z.number().nonnegative(),
    tolerance: z.number().optional(),
  })
  .strict();

const SCHEMAS: Record<string, z.ZodTypeAny> = {
  flow_metrics: flowMetricsSchema,
  aging_risks: agingRisksSchema,
  forecast_how_many: forecastHowManySchema,
  forecast_when: forecastWhenSchema,
  story_readiness: storyReadinessSchema,
  dora_summary: doraSummarySchema,
  littles_law_check: littlesLawCheckSchema,
};

const METRIC_DEFINITIONS_TEXT = `# Agile & DORA Metric Definitions

### Cycle Time
The elapsed calendar time from when work starts on an item until it is completed. We report nearest-rank percentiles (p50, p70, p85, p95).

### Lead Time
The elapsed calendar time from item creation to completion.

### Throughput
The count of work items completed per unit of time (e.g. per Monday-start week or per day).

### Work In Progress (WIP)
The count of items that have been started on or before the observation date and are not yet done.

### Aging
The calendar days an active work item has been in progress as of a given date. Items with age exceeding the p85 cycle time threshold are flagged as aging risks.

### Little's Law
A retrospective consistency check (WIP = Throughput × Cycle Time), never a forecast. It holds strictly under five stability conditions: arrivals ≈ departures, started work finishes, similar WIP at start and end, stable average age, and consistent units.

### Deployment Frequency
A DORA metric measuring how frequently code is deployed to production (e.g. deployments per week).

### Change Lead Time
A DORA metric measuring the time from code commit to deployment in production.

### Change Fail Rate
A DORA metric measuring the percentage of deployments causing a degradation or outage in production.

### Failed Deployment Recovery Time
A DORA metric measuring the time required to restore service after a production failure.

### Deployment Rework Rate
A DORA metric measuring the percentage of deployments that were unplanned or required emergency rework.
`;

/** Tell the caller when CSV rows were left out, so results are not read as complete. */
function withSkippedRows<T extends object>(result: T, skipped: number) {
  if (skipped === 0) return result;
  return { ...result, warnings: [{ code: "rows_skipped", params: { skipped } }] };
}

export function createRegistry(options: RegistryOptions) {
  const { root, maxFileBytes = 5 * 1024 * 1024 } = options;

  const tools: ToolDefinition[] = [
    {
      name: "aging_risks",
      description:
        "Identifies work items currently in progress whose age strictly exceeds the 85th percentile threshold of past cycle times, providing evidence for each flagged item.",
      inputSchema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                created: { type: ["string", "null"] },
                started: { type: ["string", "null"] },
                done: { type: ["string", "null"] },
              },
              required: ["id"],
            },
          },
          file: { type: "string" },
          as_of: { type: "string", description: "ISO date, for example 2025-10-01" },
          history_cycle_days: {
            type: "array",
            items: { type: "number" },
          },
        },
        required: ["as_of"],
        additionalProperties: false,
      },
      outputSchema: OUTPUT_SCHEMAS.aging_risks!,
    },
    {
      name: "dora_summary",
      description:
        "Calculates standard DORA metrics over a specified period: deployment frequency, change lead time, change fail rate, recovery time, and rework rate.",
      inputSchema: {
        type: "object",
        properties: {
          deployments: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                deployed_at: { type: "string" },
                commit_at: { type: "string" },
                failed: { type: "boolean" },
                restored_at: { type: ["string", "null"] },
                unplanned: { type: "boolean" },
              },
              required: ["deployed_at", "failed", "unplanned"],
            },
          },
          period: {
            type: "object",
            properties: {
              from: { type: "string" },
              to: { type: "string" },
            },
            required: ["from", "to"],
            additionalProperties: false,
          },
        },
        required: ["deployments", "period"],
        additionalProperties: false,
      },
      outputSchema: OUTPUT_SCHEMAS.dora_summary!,
    },
    {
      name: "flow_metrics",
      description:
        "Computes flow metrics including cycle time, lead time percentiles, weekly throughput, WIP count, and item aging from completed and in-progress delivery items.",
      inputSchema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                created: { type: ["string", "null"] },
                started: { type: ["string", "null"] },
                done: { type: ["string", "null"] },
              },
              required: ["id"],
            },
          },
          file: { type: "string" },
          as_of: { type: "string", description: "ISO date, for example 2025-10-01" },
          window_weeks: { type: "integer", minimum: 1, maximum: LIMITS.weeks },
        },
        required: ["as_of"],
        additionalProperties: false,
      },
      outputSchema: OUTPUT_SCHEMAS.flow_metrics!,
    },
    {
      name: "forecast_how_many",
      description:
        "Runs a bootstrap Monte Carlo simulation to forecast how many items can be completed over a specified number of future periods at various confidence levels (seed defaults to 0 for reproducible results).",
      inputSchema: {
        type: "object",
        properties: {
          samples: { type: "array", items: { type: "number" } },
          periods: { type: "integer", minimum: 1, maximum: LIMITS.periods },
          trials: { type: "integer", minimum: 1, maximum: LIMITS.trials },
          seed: { type: "number", description: "Random seed (seed defaults to 0 for reproducible results)" },
        },
        required: ["samples", "periods"],
        additionalProperties: false,
      },
      outputSchema: OUTPUT_SCHEMAS.forecast_how_many!,
    },
    {
      name: "forecast_when",
      description:
        "Runs a bootstrap Monte Carlo simulation to forecast how many periods are needed to deliver a target number of items at various confidence levels (seed defaults to 0 for reproducible results).",
      inputSchema: {
        type: "object",
        properties: {
          samples: { type: "array", items: { type: "number" } },
          n_items: { type: "number" },
          trials: { type: "integer", minimum: 1, maximum: LIMITS.trials },
          seed: { type: "number", description: "Random seed (seed defaults to 0 for reproducible results)" },
          max_periods: { type: "integer", minimum: 1, maximum: LIMITS.periods },
        },
        required: ["samples", "n_items"],
        additionalProperties: false,
      },
      outputSchema: OUTPUT_SCHEMAS.forecast_when!,
    },
    {
      name: "littles_law_check",
      description:
        "Evaluates Little's Law consistency as a retrospective consistency check (never a forecast) between Work in Progress (WIP), throughput per day, and observed cycle time within a specified tolerance under five stability conditions.",
      inputSchema: {
        type: "object",
        properties: {
          wip: { type: "number" },
          throughput_per_day: { type: "number" },
          cycle_time_days: { type: "number" },
          tolerance: { type: "number" },
        },
        required: ["wip", "throughput_per_day", "cycle_time_days"],
        additionalProperties: false,
      },
      outputSchema: OUTPUT_SCHEMAS.littles_law_check!,
    },
    {
      name: "story_readiness",
      description:
        "Evaluates a user story against the INVEST criteria (Independent, Negotiable, Valuable, Estimable, Small, Testable) and provides vertical split suggestions.",
      inputSchema: {
        type: "object",
        properties: {
          story: {
            type: "object",
            properties: {
              title: { type: "string" },
              description: { type: "string" },
              acceptance_criteria: { type: "array", items: { type: "string" } },
              links: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    type: { type: "string" },
                    target: { type: "string" },
                  },
                  required: ["type", "target"],
                },
              },
            },
            additionalProperties: false,
          },
          title: { type: "string" },
          description: { type: "string" },
          acceptance_criteria: { type: "array", items: { type: "string" } },
          links: {
            type: "array",
            items: {
              type: "object",
              properties: {
                type: { type: "string" },
                target: { type: "string" },
              },
              required: ["type", "target"],
            },
          },
        },
        additionalProperties: false,
      },
      outputSchema: OUTPUT_SCHEMAS.story_readiness!,
    },
  ];

  /** Same sandbox and size limit as the tools: symlinks out of root and oversized files are left out. */
  function readDataset(filePath: string): string | null {
    try {
      const resolved = resolveInsideRoot(root, filePath);
      return fs.statSync(resolved).isFile() ? readLimited(resolved, maxFileBytes) : null;
    } catch {
      return null;
    }
  }

  // Resources
  const resources: ResourceDefinition[] = [
    {
      uri: "metrics://definitions",
      name: "Agile & DORA Metric Definitions",
      mimeType: "text/markdown",
      description: "Standard definitions for flow metrics, DORA metrics, and Little's Law.",
      text: METRIC_DEFINITIONS_TEXT,
    },
  ];

  // Add sample datasets if found under root or repo data/
  try {
    const candidateDirs = [path.resolve(root), path.resolve(root, "data")];
    for (const dir of candidateDirs) {
      if (fs.existsSync(dir)) {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          if (file.endsWith(".csv") || file.endsWith(".json")) {
            const text = readDataset(path.join(dir, file));
            if (text === null) continue;
            resources.push({
              uri: `file://${file}`,
              name: file,
              mimeType: file.endsWith(".csv") ? "text/csv" : "application/json",
              description: `Dataset: ${file}`,
              text,
            });
          }
        }
      }
    }
  } catch {
    // Ignore non-readable directories in resource discovery
  }

  // Prompts
  const prompts: PromptDefinition[] = [
    {
      name: "daily-sm-brief",
      description:
        "Daily Scrum Master briefing prompt that inspects flow metrics, aging risks, and story readiness.",
      text: `You are an Agile Delivery assistant performing a daily Scrum Master review.
1. Call flow_metrics with the current date to inspect current WIP and weekly throughput trends.
2. Call aging_risks to identify any active work items that have exceeded historical cycle time percentiles (p85).
3. If new backlog items were raised, call story_readiness to verify INVEST compliance.
Summarize blockers, aging risks with numeric evidence, and recommend flow improvements.`,
    },
    {
      name: "forecast-for-stakeholders",
      description: "Stakeholder forecasting briefing prompt using Monte Carlo simulations.",
      text: `You are preparing a delivery forecast for business stakeholders.
1. Use historical weekly throughput samples.
2. If stakeholders ask when a scope will be delivered, call forecast_when with the item count.
3. If stakeholders ask how much work fits in a fixed timeline, call forecast_how_many with the number of periods.
Present results at 50%, 70%, 85%, and 95% confidence levels, highlighting any data warnings (low data, zero streaks, or trend shifts).`,
    },
  ];

  function run(name: string, rawInput: unknown): RunResult {
    const schema = SCHEMAS[name];
    if (!schema) {
      return {
        ok: false,
        error: {
          code: "error.unknown_tool",
          params: { tool: name },
        },
      };
    }

    try {
      assertInputSize(rawInput);
    } catch (err: unknown) {
      if (err instanceof McpToolError) {
        return { ok: false, error: { code: err.code, params: err.params } };
      }
      return {
        ok: false,
        error: { code: "error.input_too_large", params: { what: "Input", max: 10000 } },
      };
    }

    const parseResult = schema.safeParse(rawInput);
    if (!parseResult.success) {
      const fieldList = Array.from(
        new Set(
          parseResult.error.issues
            .map((iss) => iss.path.join("."))
            .filter((p) => p.length > 0),
        ),
      );
      const fields = fieldList.length > 0 ? fieldList.join(", ") : "input";
      const issues = parseResult.error.issues.map((iss) => ({
        path: iss.path.join("."),
        message: iss.message,
      }));
      return {
        ok: false,
        error: {
          code: "error.invalid_input",
          params: { tool: name, fields, issues },
        },
      };
    }

    const data = parseResult.data as Record<string, any>;

    try {
      if (name === "flow_metrics") {
        let items = data.items;
        let skipped = 0;
        if (data.file) {
          const resolvedPath = resolveInsideRoot(root, data.file);
          const csvText = readLimited(resolvedPath, maxFileBytes);
          const parsed = parseItemsCsv(csvText);
          items = parsed.items;
          skipped = parsed.skipped;
        }
        const result = flowMetrics({
          items,
          as_of: data.as_of,
          window_weeks: data.window_weeks,
        });
        return { ok: true, result: withSkippedRows(result, skipped) };
      }

      if (name === "aging_risks") {
        let items = data.items;
        let skipped = 0;
        if (data.file) {
          const resolvedPath = resolveInsideRoot(root, data.file);
          const csvText = readLimited(resolvedPath, maxFileBytes);
          const parsed = parseItemsCsv(csvText);
          items = parsed.items;
          skipped = parsed.skipped;
        }
        const result = agingRisks({
          items,
          as_of: data.as_of,
          history_cycle_days: data.history_cycle_days,
        });
        return { ok: true, result: withSkippedRows(result, skipped) };
      }

      if (name === "forecast_how_many") {
        const result = forecastHowMany({
          samples: data.samples,
          periods: data.periods,
          trials: data.trials,
          seed: data.seed,
        });
        return { ok: true, result };
      }

      if (name === "forecast_when") {
        const result = forecastWhen({
          samples: data.samples,
          n_items: data.n_items,
          trials: data.trials,
          seed: data.seed,
          max_periods: data.max_periods,
        });
        return { ok: true, result };
      }

      if (name === "story_readiness") {
        const story =
          data.story ?? {
            title: data.title,
            description: data.description,
            acceptance_criteria: data.acceptance_criteria,
            links: data.links,
          };
        const readiness = storyReadiness(story);
        const splits = suggestSplits(story);
        return { ok: true, result: { ...readiness, splits } };
      }

      if (name === "dora_summary") {
        const result = doraSummary({
          deployments: data.deployments,
          period: data.period,
        });
        return { ok: true, result };
      }

      if (name === "littles_law_check") {
        const result = littlesLawCheck({
          wip: data.wip,
          throughput_per_day: data.throughput_per_day,
          cycle_time_days: data.cycle_time_days,
          tolerance: data.tolerance,
        });
        return { ok: true, result };
      }

      return {
        ok: false,
        error: { code: "error.unknown_tool", params: { tool: name } },
      };
    } catch (err: unknown) {
      if (err instanceof McpToolError) {
        return { ok: false, error: { code: err.code, params: err.params } };
      }
      return {
        ok: false,
        error: {
          code: "error.unknown",
          params: {},
        },
      };
    }
  }

  return {
    tools,
    resources,
    prompts,
    run,
  };
}
