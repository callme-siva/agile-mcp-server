import en from "./en.json" with { type: "json" };

export interface MessageEntry {
  title: string;
  detail: string;
  action: string;
}

export type MessageCode = Exclude<keyof typeof en, "_meta">;

const CATALOG: Record<string, MessageEntry> = en as unknown as Record<string, MessageEntry>;

function fill(text: string, vars: Record<string, unknown>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

export function msg(
  code: string,
  vars: Record<string, unknown> = {},
): MessageEntry & { code: string } {
  const entry = CATALOG[code] ?? {
    title: "Unknown error",
    detail: "An error occurred with code " + code,
    action: "Contact system administrator or check logs.",
  };

  return {
    code,
    title: fill(entry.title, vars),
    detail: fill(entry.detail, vars),
    action: fill(entry.action, vars),
  };
}

export function formatErrorMessage(
  code: string,
  vars: Record<string, unknown> = {},
): string {
  const m = msg(code, vars);
  return `${code}: ${m.title}. ${m.detail} ${m.action}`;
}
