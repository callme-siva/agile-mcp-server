// Acceptance test: expected values are fixed. Change the code, not the test.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { msg } from "../../src/messages";

type Entry = { title: string; detail: string; action: string };
const ROOT = path.resolve(__dirname, "../..");
const catalog = JSON.parse(readFileSync(path.join(ROOT, "src/messages/en.json"), "utf-8")) as Record<string, Entry>;
const entries = Object.entries(catalog).filter(([k]) => k !== "_meta");
const BANNED = ["root cause", "guaranteed", "will improve by", "100%", "proven", "definitely", "caused by"];
const REQUIRED: Record<string, string[]> = {
  "error.invalid_input": ["tool"],
  "error.unknown_tool": ["tool"],
  "error.path_outside_root": [],
  "error.file_too_large": ["max"],
  "error.input_too_large": ["what", "max"],
  "error.file_unreadable": ["path"],
  "error.csv_unreadable": ["reason"],
  "warning.rows_skipped": ["skipped"],
  "warning.low_data": ["n", "min"],
  "warning.zero_streak": ["length"],
  "warning.trend": ["direction"],
  "warning.unfinished": ["percent"],
  "info.littles_law_caveat": [],
};

describe("message catalog", () => {
  it.each(Object.entries(REQUIRED))("has %s with its placeholders", (key, vars) => {
    const e = catalog[key];
    expect(e, key).toBeDefined();
    const text = `${e!.title} ${e!.detail} ${e!.action}`;
    for (const v of vars) expect(text).toContain(`{${v}}`);
  });
  it("entries are complete, errors have actions, wording is safe", () => {
    for (const [k, e] of entries) {
      expect(k).toMatch(/^(error|warning|empty|toast|info)\.[a-z0-9_]+$/);
      expect(e.title.trim() && e.detail.trim(), k).toBeTruthy();
      if (k.startsWith("error.")) expect(e.action.trim(), k).not.toBe("");
    }
    const text = JSON.stringify(catalog).toLowerCase();
    for (const p of BANNED) expect(new RegExp(`(?<![a-z])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z])`).test(text), p).toBe(false);
  });
  it("msg() fills placeholders", () => {
    expect(msg("error.file_too_large", { max: 1024 }).detail).toContain("1024");
  });
  it("tool errors never include file contents or stack traces in their message text", () => {
    for (const k of ["error.path_outside_root", "error.file_unreadable", "error.invalid_input"]) {
      expect(JSON.stringify(catalog[k])).not.toMatch(/\bat .*:\d+:\d+|\/Users\/|\/home\//);
    }
  });
});
