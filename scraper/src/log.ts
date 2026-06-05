/**
 * Minimal structured logger. We don't pull in pino or winston because
 * we genuinely don't need their features; we just want greppable output
 * during a long scrape. Lines look like:
 *
 *   2025-05-12T14:23:45.123Z [info] discover: season started season=20242025
 */
import { config } from "./config.js";

type Level = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const activeThreshold = LEVEL_ORDER[config.logLevel];

function format(level: Level, scope: string, message: string, fields?: Record<string, unknown>): string {
  const ts = new Date().toISOString();
  const parts = [`${ts} [${level}] ${scope}: ${message}`];
  if (fields) {
    for (const [k, v] of Object.entries(fields)) {
      parts.push(`${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`);
    }
  }
  return parts.join(" ");
}

export function createLogger(scope: string) {
  function emit(level: Level, message: string, fields?: Record<string, unknown>): void {
    if (LEVEL_ORDER[level] < activeThreshold) return;
    const line = format(level, scope, message, fields);
    if (level === "error" || level === "warn") {
      console.error(line);
    } else {
      console.log(line);
    }
  }

  return {
    debug: (msg: string, fields?: Record<string, unknown>) => emit("debug", msg, fields),
    info: (msg: string, fields?: Record<string, unknown>) => emit("info", msg, fields),
    warn: (msg: string, fields?: Record<string, unknown>) => emit("warn", msg, fields),
    error: (msg: string, fields?: Record<string, unknown>) => emit("error", msg, fields),
  };
}

export type Logger = ReturnType<typeof createLogger>;
