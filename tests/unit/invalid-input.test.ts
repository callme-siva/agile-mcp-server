import { describe, expect, it } from "vitest";
import path from "node:path";
import { createRegistry } from "../../src/registry.js";
import { formatErrorMessage } from "../../src/messages/index.js";

describe("Invalid input errors", () => {
  const reg = createRegistry({ root: path.resolve(__dirname, "../../data") });

  it("includes zod issue paths (field names) in message vars and formatted error", () => {
    const res = reg.run("littles_law_check", { wip: "not_a_number" });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("error.invalid_input");
      expect(res.error.params.tool).toBe("littles_law_check");
      expect(res.error.params.fields).toContain("wip");
      expect(res.error.params.fields).toContain("cycle_time_days");

      const formatted = formatErrorMessage(res.error.code, res.error.params);
      expect(formatted).toContain("Arguments provided to littles_law_check did not match the expected schema for field(s):");
      expect(formatted).toContain("wip");
      expect(formatted).toContain("cycle_time_days");
      expect(formatted).not.toContain("not_a_number");
    }
  });
});
