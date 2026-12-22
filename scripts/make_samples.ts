import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, "../data");

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return function () {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface DatasetConfig {
  prefix: string;
  seed: number;
  nItems: number;
  nDeployments: number;
  baseCycleDays: number;
  failRate: number;
}

const CONFIGS: DatasetConfig[] = [
  {
    prefix: "nexus-bank",
    seed: 101,
    nItems: 100,
    nDeployments: 40,
    baseCycleDays: 8,
    failRate: 0.15,
  },
  {
    prefix: "apex-fintech",
    seed: 202,
    nItems: 90,
    nDeployments: 35,
    baseCycleDays: 5,
    failRate: 0.08,
  },
  {
    prefix: "aero-logistics",
    seed: 303,
    nItems: 85,
    nDeployments: 32,
    baseCycleDays: 12,
    failRate: 0.2,
  },
];

function generateDataset(cfg: DatasetConfig) {
  const rand = mulberry32(cfg.seed);
  const startDate = new Date("2025-06-02T00:00:00Z");

  // 1. Generate items CSV
  const itemRows = ["id,created,started,done"];
  for (let i = 1; i <= cfg.nItems; i++) {
    const id = `${cfg.prefix.slice(0, 3).toUpperCase()}-${String(i).padStart(3, "0")}`;
    const createOffsetDays = Math.floor(rand() * 180);
    const createdDt = new Date(startDate.getTime() + createOffsetDays * 86400000);
    const createdStr = createdDt.toISOString().slice(0, 10);

    const isStarted = rand() > 0.1; // 10% not started
    if (!isStarted) {
      itemRows.push(`${id},${createdStr},,`);
      continue;
    }

    const waitDays = Math.floor(rand() * 7);
    const startedDt = new Date(createdDt.getTime() + waitDays * 86400000);
    const startedStr = startedDt.toISOString().slice(0, 10);

    const isUnfinished = rand() < 0.15; // 15% unfinished in-progress
    if (isUnfinished) {
      itemRows.push(`${id},${createdStr},${startedStr},`);
      continue;
    }

    const cycleDays = Math.max(1, Math.floor(cfg.baseCycleDays + (rand() * 10 - 3)));
    const doneDt = new Date(startedDt.getTime() + cycleDays * 86400000);
    const doneStr = doneDt.toISOString().slice(0, 10);

    itemRows.push(`${id},${createdStr},${startedStr},${doneStr}`);
  }

  const csvPath = path.join(DATA_DIR, `${cfg.prefix}-items.csv`);
  fs.writeFileSync(csvPath, itemRows.join("\n") + "\n", "utf-8");

  // 2. Generate 26 weekly throughput samples
  const throughput: number[] = [];
  for (let w = 0; w < 26; w++) {
    const weeklyCount = Math.max(0, Math.floor(4 + rand() * 8));
    throughput.push(weeklyCount);
  }
  const throughputPath = path.join(DATA_DIR, `${cfg.prefix}-throughput.json`);
  fs.writeFileSync(throughputPath, JSON.stringify(throughput, null, 2) + "\n", "utf-8");

  // 3. Generate deployments
  const deployments = [];
  let deployBaseMs = new Date("2025-07-01T08:00:00Z").getTime();
  for (let d = 1; d <= cfg.nDeployments; d++) {
    const depId = `dep-${cfg.prefix.slice(0, 3)}-${String(d).padStart(3, "0")}`;
    const leadHours = Math.max(1, Math.floor(2 + rand() * 20));
    const deployIntervalHours = Math.floor(12 + rand() * 72);
    deployBaseMs += deployIntervalHours * 3600000;

    const deployedAt = new Date(deployBaseMs).toISOString();
    const commitAt = new Date(deployBaseMs - leadHours * 3600000).toISOString();

    const failed = rand() < cfg.failRate;
    const unplanned = rand() < 0.25;

    let restoredAt: string | null = null;
    if (failed) {
      const recoveryHours = Math.max(1, Math.floor(1 + rand() * 10));
      restoredAt = new Date(deployBaseMs + recoveryHours * 3600000).toISOString();
    }

    deployments.push({
      id: depId,
      commit_at: commitAt,
      deployed_at: deployedAt,
      failed,
      restored_at: restoredAt,
      unplanned,
    });
  }

  const deployPath = path.join(DATA_DIR, `${cfg.prefix}-deployments.json`);
  fs.writeFileSync(deployPath, JSON.stringify(deployments, null, 2) + "\n", "utf-8");
}

fs.mkdirSync(DATA_DIR, { recursive: true });
for (const cfg of CONFIGS) {
  generateDataset(cfg);
}
console.log(`Generated synthetic datasets in ${DATA_DIR}`);
