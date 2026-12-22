import fs from "node:fs";
import path from "node:path";

export class McpToolError extends Error {
  code: string;
  params: Record<string, unknown>;

  constructor(code: string, params: Record<string, unknown> = {}) {
    super(code);
    this.name = "McpToolError";
    this.code = code;
    this.params = params;
  }
}

export function resolveInsideRoot(root: string, requested: string): string {
  if (requested.includes("\0")) {
    throw new McpToolError("error.path_outside_root");
  }

  const rootResolved = path.resolve(root);
  const targetResolved = path.isAbsolute(requested)
    ? path.resolve(requested)
    : path.resolve(rootResolved, requested);

  const lexicalRel = path.relative(rootResolved, targetResolved);
  if (lexicalRel.startsWith("..") || path.isAbsolute(lexicalRel)) {
    throw new McpToolError("error.path_outside_root");
  }

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(rootResolved);
  } catch {
    throw new McpToolError("error.path_outside_root");
  }

  try {
    const realTarget = fs.realpathSync(targetResolved);
    const realRel = path.relative(realRoot, realTarget);
    if (realRel.startsWith("..") || path.isAbsolute(realRel)) {
      throw new McpToolError("error.path_outside_root");
    }
  } catch (err: unknown) {
    if (err instanceof McpToolError) {
      throw err;
    }
    const nodeErr = err as { code?: string };
    if (nodeErr.code === "ENOENT") {
      throw new McpToolError("error.file_unreadable", { path: requested });
    }
    throw new McpToolError("error.path_outside_root");
  }

  return targetResolved;
}

export function readLimited(filePath: string, maxBytes = 5 * 1024 * 1024): string {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    throw new McpToolError("error.file_unreadable", { path: filePath });
  }

  if (stat.size > maxBytes) {
    throw new McpToolError("error.file_too_large", { max: maxBytes });
  }

  try {
    return fs.readFileSync(filePath, "utf-8");
  } catch {
    throw new McpToolError("error.file_unreadable", { path: filePath });
  }
}

const MAX_ARRAY_LEN = 10_000;
const MAX_STRING_LEN = 20_000;

export function assertInputSize(input: unknown): void {
  function check(val: unknown): void {
    if (val === null || val === undefined) return;
    if (typeof val === "string") {
      if (val.length > MAX_STRING_LEN) {
        throw new McpToolError("error.input_too_large", { what: "String", max: MAX_STRING_LEN });
      }
    } else if (Array.isArray(val)) {
      if (val.length > MAX_ARRAY_LEN) {
        throw new McpToolError("error.input_too_large", { what: "Array", max: MAX_ARRAY_LEN });
      }
      for (const item of val) {
        check(item);
      }
    } else if (typeof val === "object") {
      for (const prop of Object.values(val)) {
        check(prop);
      }
    }
  }

  check(input);
}
