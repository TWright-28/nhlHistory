/**
 * Centralized configuration. Reads env vars, validates them, exposes
 * typed constants. Throws at startup if anything required is missing
 * so we never get cryptic errors deep in a scrape.
 */
import "dotenv/config";

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function intWithDefault(name: string, defaultValue: number): number {
  const raw = process.env[name];
  if (!raw) return defaultValue;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n)) {
    throw new Error(`Env var ${name} must be an integer, got: ${raw}`);
  }
  return n;
}

export const config = {
  databaseUrl: required("DATABASE_URL"),

  nhl: {
    baseUrl: "https://api-web.nhle.com/v1",
    maxConcurrent: intWithDefault("NHL_API_MAX_CONCURRENT", 4),
    minIntervalMs: intWithDefault("NHL_API_MIN_INTERVAL_MS", 250),
    requestTimeoutMs: intWithDefault("NHL_API_REQUEST_TIMEOUT_MS", 15000),
  },

  logLevel: (process.env.LOG_LEVEL ?? "info") as
    | "debug"
    | "info"
    | "warn"
    | "error",
} as const;
