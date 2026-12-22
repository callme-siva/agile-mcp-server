import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveInsideRoot, readLimited, assertInputSize } from "../src/sandbox.js";
import { createRegistry } from "../src/registry.js";

function testAttackVector(name: string, fn: () => void): string {
  try {
    fn();
    return `FAIL (no error thrown)`;
  } catch (err: any) {
    return `BLOCKED (${err?.code ?? err?.message})`;
  }
}

const base = mkdtempSync(path.join(tmpdir(), "attack-test-"));
const root = path.join(base, "root");
const outside = path.join(base, "outside");
mkdirSync(root);
mkdirSync(outside);

writeFileSync(path.join(root, "allowed.csv"), "id\n1\n");
writeFileSync(path.join(outside, "secret.txt"), "SECRET_DATA");
symlinkSync(path.join(outside, "secret.txt"), path.join(root, "symlink-outside.txt"));

const hugeFile = path.join(root, "huge.csv");
writeFileSync(hugeFile, "x".repeat(100));

const results: Record<string, string> = {
  "Path traversal (..)": testAttackVector("relative", () => resolveInsideRoot(root, "../outside/secret.txt")),
  "Deep traversal (sub/../../)": testAttackVector("deep", () => resolveInsideRoot(root, "sub/../../outside/secret.txt")),
  "Absolute path outside root": testAttackVector("absolute", () => resolveInsideRoot(root, "/etc/passwd")),
  "Null byte injection": testAttackVector("null-byte", () => resolveInsideRoot(root, "allowed.csv\0.png")),
  "Prefix collision trick (root-evil)": testAttackVector("prefix", () => resolveInsideRoot(root, `../${path.basename(root)}-evil/file.csv`)),
  "Symlink escape": testAttackVector("symlink", () => resolveInsideRoot(root, "symlink-outside.txt")),
  "File size limit (exceeds cap)": testAttackVector("file-size", () => readLimited(hugeFile, 50)),
  "Array input size cap (>10k)": testAttackVector("array-cap", () => assertInputSize({ items: new Array(10001).fill(1) })),
  "String input size cap (>20k)": testAttackVector("string-cap", () => assertInputSize({ text: "a".repeat(20001) })),
  "Registry tool injection": (() => {
    const reg = createRegistry({ root });
    const r = reg.run("rm_rf", {});
    return r.ok ? "FAIL" : `BLOCKED (${(r as any).error.code})`;
  })(),
  "Extra argument injection": (() => {
    const reg = createRegistry({ root });
    const r = reg.run("littles_law_check", { wip: 1, throughput_per_day: 1, cycle_time_days: 1, injected: true });
    return r.ok ? "FAIL" : `BLOCKED (${(r as any).error.code})`;
  })(),
};

console.log("=== Sandbox Attack List Results ===");
for (const [attack, status] of Object.entries(results)) {
  console.log(`- ${attack.padEnd(38)}: ${status}`);
}
