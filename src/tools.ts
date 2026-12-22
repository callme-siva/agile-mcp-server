import { msg } from "./messages/index.js";
import { McpToolError } from "./sandbox.js";

export interface Item {
  id: string;
  created?: string | null;
  started?: string | null;
  done?: string | null;
}

export interface Deployment {
  id?: string;
  deployed_at: string;
  commit_at?: string;
  failed: boolean;
  restored_at?: string | null;
  unplanned: boolean;
}

export interface Link {
  type: string;
  target: string;
}

export interface Story {
  title?: string;
  description?: string;
  acceptance_criteria?: string[];
  links?: Link[];
}

export interface SplitSuggestion {
  pattern: string;
  reason: string;
}

export interface LetterEvaluation {
  status: "pass" | "warn" | "fail";
  reasons: string[];
}

export interface StoryReadinessResult {
  letters: {
    I: LetterEvaluation;
    N: LetterEvaluation;
    V: LetterEvaluation;
    E: LetterEvaluation;
    S: LetterEvaluation;
    T: LetterEvaluation;
  };
  verdict: "pass" | "warn" | "fail";
}

/**
 * Calculates calendar days between two ISO date strings (inclusive/exclusive difference)
 */
function calendarDays(fromIso: string, toIso: string): number {
  const fromMs = new Date(fromIso.slice(0, 10) + "T00:00:00Z").getTime();
  const toMs = new Date(toIso.slice(0, 10) + "T00:00:00Z").getTime();
  return Math.round((toMs - fromMs) / 86400000);
}

/**
 * Nearest-rank percentile: ceil(p/100 * n)-th smallest (1-indexed). Empty array -> null.
 */
function nearestRank(sortedAsc: number[], p: number): number | null {
  const n = sortedAsc.length;
  if (n === 0) return null;
  const rank = Math.ceil((p / 100) * n);
  const index = Math.max(0, Math.min(n - 1, rank - 1));
  return sortedAsc[index] ?? null;
}

// ---------------------------------------------------------------------------
// 6.1 flowMetrics
// ---------------------------------------------------------------------------
export function flowMetrics(input: {
  items: Item[];
  as_of: string;
  window_weeks?: number;
}) {
  const { items, as_of, window_weeks = 8 } = input;
  const asOfDate = as_of.slice(0, 10);

  // Finished items on or before as_of
  const finishedOnOrBefore = items.filter((item) => {
    if (!item.started || !item.done) return false;
    return item.done.slice(0, 10) <= asOfDate;
  });

  // Cycle times in calendar days
  const cycleTimes = finishedOnOrBefore
    .map((item) => calendarDays(item.started!, item.done!))
    .sort((a, b) => a - b);

  // Lead times (items with created and done <= as_of)
  const leadTimes = finishedOnOrBefore
    .filter((item) => Boolean(item.created))
    .map((item) => calendarDays(item.created!, item.done!))
    .sort((a, b) => a - b);

  // WIP: items started on or before as_of and not done by it
  const inProgress = items.filter((item) => {
    if (!item.started) return false;
    const startedDate = item.started.slice(0, 10);
    if (startedDate > asOfDate) return false;
    if (!item.done) return true;
    return item.done.slice(0, 10) > asOfDate;
  });

  const wip = inProgress.length;

  // Aging: oldest first, ties by id
  const aging = inProgress
    .map((item) => ({
      id: item.id,
      age_days: calendarDays(item.started!, asOfDate),
    }))
    .sort((a, b) => {
      if (b.age_days !== a.age_days) return b.age_days - a.age_days;
      return a.id.localeCompare(b.id);
    });

  // Throughput per Monday-start week: last window_weeks ending with the week containing as_of
  const asOfDt = new Date(asOfDate + "T00:00:00Z");
  const dayOfWeek = asOfDt.getUTCDay(); // 0 is Sunday, 1 is Monday
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const currentWeekMondayMs = asOfDt.getTime() - daysSinceMonday * 86400000;

  const weekStarts: string[] = [];
  for (let i = window_weeks - 1; i >= 0; i--) {
    const mondayMs = currentWeekMondayMs - i * 7 * 86400000;
    const mondayIso = new Date(mondayMs).toISOString().slice(0, 10);
    weekStarts.push(mondayIso);
  }

  // Count done items in each week
  const throughput_per_week = weekStarts.map((weekStart) => {
    const weekEndMs = new Date(weekStart + "T00:00:00Z").getTime() + 7 * 86400000;
    const weekEndIso = new Date(weekEndMs).toISOString().slice(0, 10);

    const count = finishedOnOrBefore.filter((item) => {
      const doneIso = item.done!.slice(0, 10);
      return doneIso >= weekStart && doneIso < weekEndIso;
    }).length;

    return { week_start: weekStart, count };
  });

  return {
    cycle_time_days: {
      p50: nearestRank(cycleTimes, 50),
      p70: nearestRank(cycleTimes, 70),
      p85: nearestRank(cycleTimes, 85),
      p95: nearestRank(cycleTimes, 95),
      n: cycleTimes.length,
    },
    lead_time_days: {
      p50: nearestRank(leadTimes, 50),
      p85: nearestRank(leadTimes, 85),
      n: leadTimes.length,
    },
    throughput_per_week,
    wip,
    aging,
  };
}

// ---------------------------------------------------------------------------
// 6.2 agingRisks
// ---------------------------------------------------------------------------
export function agingRisks(input: {
  items: Item[];
  as_of: string;
  history_cycle_days?: number[];
}) {
  const { items, as_of } = input;
  const asOfDate = as_of.slice(0, 10);

  let history = input.history_cycle_days;
  if (!history) {
    history = items
      .filter((item) => item.started && item.done && item.done.slice(0, 10) <= asOfDate)
      .map((item) => calendarDays(item.started!, item.done!));
  }

  if (history.length === 0) {
    return {
      threshold_days: null,
      flagged: [],
    };
  }

  const sortedHistory = [...history].sort((a, b) => a - b);
  const threshold = nearestRank(sortedHistory, 85);

  if (threshold === null) {
    return {
      threshold_days: null,
      flagged: [],
    };
  }

  // In-progress items at as_of
  const inProgress = items.filter((item) => {
    if (!item.started) return false;
    const startedDate = item.started.slice(0, 10);
    if (startedDate > asOfDate) return false;
    if (!item.done) return true;
    return item.done.slice(0, 10) > asOfDate;
  });

  const flagged = inProgress
    .map((item) => {
      const age_days = calendarDays(item.started!, asOfDate);
      return {
        id: item.id,
        age_days,
        evidence: `Item ${item.id} has an age of ${age_days} days which strictly exceeds the p85 cycle time threshold of ${threshold} days.`,
      };
    })
    .filter((item) => item.age_days > threshold)
    .sort((a, b) => {
      if (b.age_days !== a.age_days) return b.age_days - a.age_days;
      return a.id.localeCompare(b.id);
    });

  return {
    threshold_days: threshold,
    flagged,
  };
}

// ---------------------------------------------------------------------------
// 6.3 Forecasts (mulberry32 seeded PRNG)
// ---------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return function () {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mean(numbers: number[]): number {
  if (numbers.length === 0) return 0;
  return numbers.reduce((sum, n) => sum + n, 0) / numbers.length;
}

function checkForecastWarnings(samples: number[]): { code: string; params: Record<string, unknown> }[] {
  const warnings: { code: string; params: Record<string, unknown> }[] = [];
  const n = samples.length;

  // 1. low_data (n < 10)
  if (n < 10) {
    warnings.push({ code: "low_data", params: { n, min: 10 } });
  }

  // 2. zero_streak (longest zero run >= 3)
  let maxZeroRun = 0;
  let currentZeroRun = 0;
  for (const val of samples) {
    if (val === 0) {
      currentZeroRun++;
      if (currentZeroRun > maxZeroRun) maxZeroRun = currentZeroRun;
    } else {
      currentZeroRun = 0;
    }
  }
  if (maxZeroRun >= 3) {
    warnings.push({ code: "zero_streak", params: { length: maxZeroRun } });
  }

  // 3. trend (first vs last n//2 samples, relative change of means >= 0.25)
  const half = Math.floor(n / 2);
  if (half >= 2) {
    const firstHalf = samples.slice(0, half);
    const lastHalf = samples.slice(n - half);
    const m1 = mean(firstHalf);
    const m2 = mean(lastHalf);

    let relChange = 0;
    let direction: "up" | "down" = "up";

    if (m1 === 0) {
      if (m2 > 0) {
        relChange = 1.0;
        direction = "up";
      }
    } else {
      relChange = Math.abs(m2 - m1) / m1;
      direction = m2 >= m1 ? "up" : "down";
    }

    if (relChange >= 0.25 - 1e-9) {
      warnings.push({ code: "trend", params: { direction } });
    }
  }

  return warnings;
}

export function forecastHowMany(input: {
  samples: number[];
  periods: number;
  trials?: number;
  seed?: number;
}) {
  const { samples, periods, trials = 10_000, seed = 0 } = input;
  if (!samples || samples.length === 0) {
    throw new Error("Samples array must not be empty");
  }
  if (samples.some((s) => s < 0)) {
    throw new Error("Samples must not contain negative values");
  }
  if (periods <= 0) {
    throw new Error("Periods must be greater than zero");
  }
  if (trials <= 0) {
    throw new Error("Trials must be greater than zero");
  }

  const rand = mulberry32(seed);
  const n = samples.length;
  const outcomes: number[] = new Array(trials);

  for (let t = 0; t < trials; t++) {
    let sum = 0;
    for (let p = 0; p < periods; p++) {
      const idx = Math.floor(rand() * n);
      sum += samples[idx]!;
    }
    outcomes[t] = Math.floor(sum + 1e-9);
  }

  outcomes.sort((a, b) => a - b);

  // Confidence c: nearest-rank percentile (100 - c) of sorted outcomes
  const getPercentile = (c: number): number => {
    const p = 100 - c;
    const rank = Math.ceil((p / 100) * trials);
    const idx = Math.max(0, Math.min(trials - 1, rank - 1));
    return outcomes[idx]!;
  };

  const warnings = checkForecastWarnings(samples);

  return {
    at_confidence: {
      "50": getPercentile(50),
      "70": getPercentile(70),
      "85": getPercentile(85),
      "95": getPercentile(95),
    },
    trials,
    seed,
    warnings,
  };
}

export function forecastWhen(input: {
  samples: number[];
  n_items: number;
  trials?: number;
  seed?: number;
  max_periods?: number;
}) {
  const { samples, n_items, trials = 10_000, seed = 0, max_periods = 520 } = input;
  if (!samples || samples.length === 0) {
    throw new Error("Samples array must not be empty");
  }
  if (samples.some((s) => s < 0)) {
    throw new Error("Samples must not contain negative values");
  }
  if (n_items <= 0) {
    throw new Error("n_items must be greater than zero");
  }
  if (trials <= 0) {
    throw new Error("Trials must be greater than zero");
  }

  const rand = mulberry32(seed);
  const n = samples.length;
  const finishedPeriods: number[] = [];
  let unfinishedCount = 0;

  for (let t = 0; t < trials; t++) {
    let sum = 0;
    let period = 0;
    let finished = false;

    while (period < max_periods) {
      period++;
      const idx = Math.floor(rand() * n);
      sum += samples[idx]!;
      if (sum >= n_items) {
        finished = true;
        break;
      }
    }

    if (finished) {
      finishedPeriods.push(period);
    } else {
      unfinishedCount++;
    }
  }

  finishedPeriods.sort((a, b) => a - b);

  // Value at confidence c = nearest-rank percentile c of finished trials,
  // null if fewer than ceil(c/100 * trials) finished
  const getPercentile = (c: number): number | null => {
    const requiredFinished = Math.ceil((c / 100) * trials);
    if (finishedPeriods.length < requiredFinished) {
      return null;
    }
    const rank = Math.ceil((c / 100) * finishedPeriods.length);
    const idx = Math.max(0, Math.min(finishedPeriods.length - 1, rank - 1));
    return finishedPeriods[idx] ?? null;
  };

  const warnings = checkForecastWarnings(samples);
  if (unfinishedCount > 0) {
    const percent = Math.round((unfinishedCount / trials) * 100);
    warnings.push({ code: "unfinished", params: { percent } });
  }

  return {
    at_confidence: {
      "50": getPercentile(50),
      "70": getPercentile(70),
      "85": getPercentile(85),
      "95": getPercentile(95),
    },
    trials,
    seed,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 6.4 storyReadiness and suggestSplits
// ---------------------------------------------------------------------------
export function storyReadiness(story: Story): StoryReadinessResult {
  const title = (story.title ?? "").trim();
  const desc = (story.description ?? "").trim();
  const criteria = story.acceptance_criteria ?? [];
  const links = story.links ?? [];

  const textAndCriteria = [title, desc, ...criteria].join(" ");
  const titleAndDesc = [title, desc].join(" ").toLowerCase();

  // --- I (Independent) ---
  const c = links.filter((l) => l.type === "depends_on" || l.type === "blocked_by").length;

  const depPatterns = [
    /\bdepends on\b/g,
    /\bblocked by\b/g,
    /\bafter\b.{0,40}\b(?:is|are) (?:done|complete|completed|finished|ready)\b/g,
    /\bonce\b.{0,40}\b(?:is|are) (?:done|complete|completed|finished|ready)\b/g,
    /\bwaiting (?:on|for)\b/g,
  ];

  let k = 0;
  for (const pat of depPatterns) {
    const matches = titleAndDesc.match(pat);
    if (matches) {
      k += matches.length;
    }
  }

  const depTotal = c + k;
  let statusI: "pass" | "warn" | "fail" = "pass";
  const reasonsI: string[] = [];
  if (depTotal >= 2) {
    statusI = "fail";
    reasonsI.push("multiple_dependencies");
  } else if (depTotal === 1) {
    statusI = "warn";
    reasonsI.push("dependency");
  }

  // --- N (Negotiable) ---
  const nPatterns = [
    /\b(?:button|dropdown|drop-down|checkbox|radio button|pixel|px|font|margin|padding)\b/gi,
    /#[0-9a-f]{3,6}\b/gi,
    /\bcolou?r\b/gi,
  ];

  let nMatches = 0;
  for (const pat of nPatterns) {
    const matches = textAndCriteria.match(pat);
    if (matches) {
      nMatches += matches.length;
    }
  }

  let statusN: "pass" | "warn" | "fail" = "pass";
  const reasonsN: string[] = [];
  if (nMatches >= 4) {
    statusN = "fail";
    reasonsN.push("over_specified");
  } else if (nMatches >= 2) {
    statusN = "warn";
    reasonsN.push("over_specified");
  }

  // --- V (Valuable) ---
  const soThatMatch = /(?:\bso that\b|\bin order to\b)([\s\S]*)/i.exec(desc);
  let statusV: "pass" | "warn" | "fail" = "pass";
  const reasonsV: string[] = [];

  if (!soThatMatch) {
    statusV = "fail";
    reasonsV.push("no_benefit");
  } else {
    const afterBenefit = soThatMatch[1] ?? "";
    const clauseMatch = /^([^.!?\n]+)/.exec(afterBenefit);
    const clause = (clauseMatch ? clauseMatch[1] : afterBenefit) ?? "";

    const techWords = /\b(?:database|api|endpoint|schema|refactor|class|function|microservice|migration|framework|library|table|index|cache|server|backend|frontend)\b/i;
    if (techWords.test(clause)) {
      statusV = "warn";
      reasonsV.push("technical_benefit");
    }
  }

  // --- E (Estimable) ---
  const ePatterns = [
    /\btbd\b/gi,
    /\bsomehow\b/gi,
    /\betc\b\.?/gi,
    /\band so on\b/gi,
    /\bsimilar to\b/gi,
    /\bas needed\b/gi,
    /\b(?:investigate|research|figure out|explore)\b/gi,
  ];

  let eMatches = 0;
  for (const pat of ePatterns) {
    const matches = textAndCriteria.match(pat);
    if (matches) {
      eMatches += matches.length;
    }
  }

  let statusE: "pass" | "warn" | "fail" = "pass";
  const reasonsE: string[] = [];
  if (eMatches >= 2) {
    statusE = "fail";
    reasonsE.push("unknowns");
  } else if (eMatches === 1) {
    statusE = "warn";
    reasonsE.push("unknowns");
  }

  // --- S (Small) ---
  const reasonsS: string[] = [];
  let isFailS = false;
  let isWarnS = false;

  if (criteria.length > 7) {
    reasonsS.push("too_many_ac");
    isFailS = true;
  } else if (criteria.length > 5) {
    reasonsS.push("many_ac");
    isWarnS = true;
  }

  if (/\b(?:and|or)\b|\//i.test(title)) {
    reasonsS.push("compound_title");
    isWarnS = true;
  }

  const wordCount = [title, desc].join(" ").trim().split(/\s+/).filter(Boolean).length;
  if (wordCount > 120) {
    reasonsS.push("long_text");
    isWarnS = true;
  }

  const statusS: "pass" | "warn" | "fail" = isFailS ? "fail" : isWarnS ? "warn" : "pass";

  // --- T (Testable) ---
  let statusT: "pass" | "warn" | "fail" = "pass";
  const reasonsT: string[] = [];

  if (criteria.length === 0) {
    statusT = "fail";
    reasonsT.push("no_ac");
  } else {
    const testablePattern = /\d|\b(?:should|must|shall|returns?|displays?|shows?|within|at least|at most|less than|more than|error|valid|invalid|given|when|then)\b/i;
    const hasMeasurable = criteria.some((c) => testablePattern.test(c));
    if (!hasMeasurable) {
      statusT = "warn";
      reasonsT.push("not_measurable");
    }
  }

  // Calculate overall verdict
  const letters = {
    I: { status: statusI, reasons: reasonsI },
    N: { status: statusN, reasons: reasonsN },
    V: { status: statusV, reasons: reasonsV },
    E: { status: statusE, reasons: reasonsE },
    S: { status: statusS, reasons: reasonsS },
    T: { status: statusT, reasons: reasonsT },
  };

  const allStatuses = Object.values(letters).map((l) => l.status);
  let verdict: "pass" | "warn" | "fail" = "pass";
  if (allStatuses.includes("fail")) {
    verdict = "fail";
  } else if (allStatuses.includes("warn")) {
    verdict = "warn";
  }

  return { letters, verdict };
}

export function suggestSplits(story: Story): SplitSuggestion[] {
  const suggestions: SplitSuggestion[] = [];
  const title = (story.title ?? "").trim();
  const criteria = story.acceptance_criteria ?? [];

  // Compound title
  if (/\b(?:and|or)\b|\//i.test(title)) {
    suggestions.push({
      pattern: "workflow_steps",
      reason: "Story title contains compound actions; split along user workflow steps.",
    });
    suggestions.push({
      pattern: "business_rules",
      reason: "Story title suggests multiple intents; split by core vs specialized business rules.",
    });
  }

  // Many criteria
  if (criteria.length > 5) {
    suggestions.push({
      pattern: "data_variations",
      reason: "High number of acceptance criteria suggests splitting by input data variations or personas.",
    });
  }

  // Unknowns
  const readiness = storyReadiness(story);
  if (readiness.letters.E.reasons.includes("unknowns")) {
    suggestions.push({
      pattern: "spidr_spike",
      reason: "Story contains significant unknowns; conduct a time-boxed spike before implementation.",
    });
  }

  return suggestions;
}

// ---------------------------------------------------------------------------
// 6.5 doraSummary
// ---------------------------------------------------------------------------
export function doraSummary(input: {
  deployments: Deployment[];
  period: { from: string; to: string };
}) {
  const { deployments, period } = input;
  const fromIso = period.from.slice(0, 10);
  const toIso = period.to.slice(0, 10);

  // Inclusive days in period
  const fromMs = new Date(fromIso + "T00:00:00Z").getTime();
  const toMs = new Date(toIso + "T00:00:00Z").getTime();
  const daysInPeriod = Math.round((toMs - fromMs) / 86400000) + 1;
  const weeksInPeriod = daysInPeriod / 7;

  // Filter deployments deployed within the inclusive period
  const inPeriod = deployments.filter((d) => {
    const deployedDate = d.deployed_at.slice(0, 10);
    return deployedDate >= fromIso && deployedDate <= toIso;
  });

  const definitions: Record<string, { text: string; source: string }> = {
    deployment_frequency: {
      text: "How often an organization successfully releases to production.",
      source: "https://dora.dev/guides/dora-metrics/",
    },
    change_lead_time: {
      text: "The time it takes for a commit to get into production.",
      source: "https://dora.dev/guides/dora-metrics/",
    },
    change_fail_rate: {
      text: "The percentage of deployments causing a failure in production.",
      source: "https://dora.dev/guides/dora-metrics/",
    },
    failed_deployment_recovery_time: {
      text: "How long it takes an organization to recover from a failure in production.",
      source: "https://dora.dev/guides/dora-metrics/",
    },
    deployment_rework_rate: {
      text: "The percentage of deployments that are unplanned or require rework.",
      source: "https://dora.dev/guides/dora-metrics/",
    },
  };

  const n = inPeriod.length;
  if (n === 0) {
    return {
      n_deployments: 0,
      deployment_frequency_per_week: 0,
      change_lead_time_hours_p50: null,
      change_fail_rate: null,
      failed_deployment_recovery_hours_p50: null,
      deployment_rework_rate: null,
      definitions,
    };
  }

  const deployment_frequency_per_week = n / weeksInPeriod;

  // Change lead time hours (deployed_at - commit_at)
  const leadTimesHours = inPeriod
    .filter((d) => Boolean(d.commit_at))
    .map((d) => {
      const depMs = new Date(d.deployed_at).getTime();
      const comMs = new Date(d.commit_at!).getTime();
      return Math.round((depMs - comMs) / 3600000);
    })
    .sort((a, b) => a - b);

  const change_lead_time_hours_p50 = nearestRank(leadTimesHours, 50);

  // Change fail rate: failed / total
  const failedCount = inPeriod.filter((d) => d.failed).length;
  const change_fail_rate = failedCount / n;

  // Failed deployment recovery hours: restored_at - deployed_at for failed with restore time
  const recoveryHours = inPeriod
    .filter((d) => d.failed && d.restored_at)
    .map((d) => {
      const resMs = new Date(d.restored_at!).getTime();
      const depMs = new Date(d.deployed_at).getTime();
      return Math.round((resMs - depMs) / 3600000);
    })
    .sort((a, b) => a - b);

  const failed_deployment_recovery_hours_p50 = nearestRank(recoveryHours, 50);

  // Deployment rework rate: unplanned / total
  const unplannedCount = inPeriod.filter((d) => d.unplanned).length;
  const deployment_rework_rate = unplannedCount / n;

  return {
    n_deployments: n,
    deployment_frequency_per_week,
    change_lead_time_hours_p50,
    change_fail_rate,
    failed_deployment_recovery_hours_p50,
    deployment_rework_rate,
    definitions,
  };
}

// ---------------------------------------------------------------------------
// 6.6 littlesLawCheck
// ---------------------------------------------------------------------------
export function littlesLawCheck(input: {
  wip: number;
  throughput_per_day: number;
  cycle_time_days: number;
  tolerance?: number;
}) {
  const { wip, throughput_per_day, cycle_time_days, tolerance = 0.2 } = input;

  const caveatEntry = msg("info.littles_law_caveat");
  const caveat = `${caveatEntry.detail} ${caveatEntry.action}`.trim();

  if (throughput_per_day === 0) {
    return {
      expected_cycle_time_days: null,
      consistent: null,
      ratio: null,
      explanation: "With zero throughput per day, expected cycle time cannot be computed under Little's Law.",
      caveat,
    };
  }

  const expected = wip / throughput_per_day;
  const ratio = cycle_time_days / expected;
  const diff = Math.round(Math.abs(ratio - 1) * 1e9) / 1e9;
  const consistent = diff <= tolerance;

  const pctDiff = Math.round(Math.abs(ratio - 1) * 100);
  const explanation = consistent
    ? `Observed cycle time of ${cycle_time_days} days is consistent with Little's Law expected cycle time of ${expected} days (within ${Math.round(tolerance * 100)}% tolerance).`
    : `Observed cycle time of ${cycle_time_days} days diverges by ${pctDiff}% from the expected cycle time of ${expected} days, exceeding the ${Math.round(tolerance * 100)}% tolerance limit.`;

  return {
    expected_cycle_time_days: expected,
    consistent,
    ratio,
    explanation,
    caveat,
  };
}

// ---------------------------------------------------------------------------
// 6.7 parseItemsCsv
// ---------------------------------------------------------------------------
export function parseItemsCsv(text: string): { items: Item[]; skipped: number } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    throw new McpToolError("error.csv_unreadable", { reason: "CSV content is empty" });
  }

  const headerLine = lines[0]!;
  const headers = headerLine.split(",").map((h) => h.trim().toLowerCase());

  const idCol = headers.indexOf("id");
  if (idCol === -1) {
    throw new McpToolError("error.csv_unreadable", { reason: "Missing required 'id' column" });
  }

  const createdCol = headers.indexOf("created");
  const startedCol = headers.indexOf("started");
  const doneCol = headers.indexOf("done");

  const items: Item[] = [];
  let skipped = 0;

  function parseDate(val: string | undefined): { ok: boolean; value: string | null } {
    if (!val || val.trim() === "") return { ok: true, value: null };
    const trimmed = val.trim();
    // Validate ISO date format YYYY-MM-DD or full timestamp
    if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      return { ok: false, value: null };
    }
    const ms = Date.parse(trimmed);
    if (isNaN(ms)) {
      return { ok: false, value: null };
    }
    return { ok: true, value: trimmed };
  }

  for (let i = 1; i < lines.length; i++) {
    const row = lines[i]!.split(",").map((cell) => cell.trim());
    const id = row[idCol];
    if (!id) {
      skipped++;
      continue;
    }

    const createdRes = createdCol >= 0 ? parseDate(row[createdCol]) : { ok: true, value: null };
    const startedRes = startedCol >= 0 ? parseDate(row[startedCol]) : { ok: true, value: null };
    const doneRes = doneCol >= 0 ? parseDate(row[doneCol]) : { ok: true, value: null };

    if (!createdRes.ok || !startedRes.ok || !doneRes.ok) {
      skipped++;
      continue;
    }

    items.push({
      id,
      created: createdRes.value,
      started: startedRes.value,
      done: doneRes.value,
    });
  }

  return { items, skipped };
}
