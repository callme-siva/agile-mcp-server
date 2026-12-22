// Acceptance test: expected values are fixed. Change the code, not the test.
// Runs every example story in vectors/story-vectors.json.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { storyReadiness, suggestSplits } from "../../src/tools";

type Vector = { name: string; story: Parameters<typeof storyReadiness>[0]; expected: { letters: Record<string, { status: string; reasons: string[] }>; verdict: string } };
const VECTORS = JSON.parse(readFileSync(path.join(__dirname, "vectors/story-vectors.json"), "utf-8")) as Vector[];

describe("storyReadiness matches the shared INVEST vectors", () => {
  it.each(VECTORS.map((v) => [v.name, v] as const))("%s", (_name, v) => {
    const r = storyReadiness(v.story);
    const letters = Object.fromEntries(Object.entries(r.letters).map(([k, l]) => [k, { status: l.status, reasons: l.reasons }]));
    expect(letters).toEqual(v.expected.letters);
    expect(r.verdict).toBe(v.expected.verdict);
  });

  it("letters come back in INVEST order and missing fields are tolerated", () => {
    const r = storyReadiness({ title: "Only a title" });
    expect(Object.keys(r.letters)).toEqual(["I", "N", "V", "E", "S", "T"]);
    expect(r.letters.T!.status).toBe("fail");
  });

  it("the benefit is the rest of the sentence after 'so that'", () => {
    const r = storyReadiness({ title: "X", description: "As a user I want X so that I save time. The API is fast.", acceptance_criteria: ["Shows 1 result"] });
    expect(r.letters.V!.status).toBe("pass");
  });
});

describe("suggestSplits", () => {
  const compound = {
    title: "Search and filter orders",
    description: "As a clerk I want to look up orders so that I find them quickly.",
    acceptance_criteria: Array.from({ length: 8 }, (_, i) => `Rule ${i} must hold`),
  };
  it("compound titles and many criteria give vertical, named suggestions with reasons", () => {
    const out = suggestSplits(compound);
    const patterns = out.map((s) => s.pattern);
    expect(patterns).toEqual(expect.arrayContaining(["workflow_steps", "business_rules", "data_variations"]));
    expect(out.every((s) => s.reason.length > 0)).toBe(true);
    expect(patterns.some((p) => /layer|frontend|component/.test(p))).toBe(false);
  });
  it("unknowns suggest a spike", () => {
    const out = suggestSplits({ title: "Upload documents", description: "As a clerk I want to upload so that records are complete. TBD how. Somehow.", acceptance_criteria: ["Files up to 10 MB upload"] });
    expect(out.map((s) => s.pattern)).toContain("spidr_spike");
  });
  it("a clean story needs no split", () => {
    expect(suggestSplits({ title: "Reset password by email", description: "As a user I want a link so that I regain access.", acceptance_criteria: ["A link is emailed within 5 minutes"] })).toEqual([]);
  });
});
