/**
 * Rate-limited, retrying client for the NHL Web API.
 *
 * Design:
 *   - One Bottleneck instance enforces global concurrency + spacing.
 *     Every request, regardless of which method called it, goes through
 *     the same limiter.
 *   - Retries on 5xx and 429 with exponential backoff. We treat 404 as
 *     a real "not found" - old seasons / defunct teams often 404.
 *   - Per-request timeout via AbortController so we never hang.
 *   - Returns parsed JSON typed as the caller specifies.
 *
 * The methods (getClubSchedule, getStandingsNow, ...) are typed wrappers
 * around `request<T>`. Add a new endpoint = add a new method here.
 */
import Bottleneck from "bottleneck";
import { config } from "../config.js";
import { createLogger } from "../log.js";
import type {
  ClubScheduleResponse,
  StandingsResponse,
  SeasonListResponse,
} from "./types.js";

const log = createLogger("nhl");

// Status codes that justify a retry. 429 = rate limited; 5xx = server error.
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

// How many times to retry a single request before giving up.
const MAX_ATTEMPTS = 4;

/** Sleep for n milliseconds. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Backoff schedule. First retry waits 1s, then 4s, then 16s.
 * Caps at attempt 3 (we never wait longer than 16s here).
 */
function backoffMs(attempt: number): number {
  return Math.min(16_000, 1000 * 4 ** (attempt - 1));
}

/**
 * Error thrown for non-retryable failures (404s, malformed JSON, etc.)
 * or when we've exhausted retries.
 */
export class NhlApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly url?: string,
  ) {
    super(message);
    this.name = "NhlApiError";
  }
}

/**
 * Thrown specifically when the API returns 404. Often expected (e.g.
 * asking for a team that didn't exist in a given season), so callers
 * can catch and treat as "no data" rather than a true failure.
 */
export class NotFoundError extends NhlApiError {
  constructor(url: string) {
    super(`404 Not Found: ${url}`, 404, url);
    this.name = "NotFoundError";
  }
}

export class NhlClient {
  private readonly limiter: Bottleneck;

  constructor() {
    this.limiter = new Bottleneck({
      maxConcurrent: config.nhl.maxConcurrent,
      minTime: config.nhl.minIntervalMs,
    });

    // Surface limiter health for visibility during long runs.
    this.limiter.on("error", (err) => {
      log.error("limiter error", { message: (err as Error).message });
    });
  }

  /**
   * The core request method. Every API call funnels through here so the
   * rate limit, timeout, and retry policy are consistent.
   */
  private async request<T>(path: string): Promise<T> {
    const url = `${config.nhl.baseUrl}${path}`;

    return this.limiter.schedule(async () => {
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        // Fresh AbortController per attempt - can't be reused after timing out.
        const controller = new AbortController();
        const timer = setTimeout(
          () => controller.abort(),
          config.nhl.requestTimeoutMs,
        );

        try {
          const res = await fetch(url, {
            signal: controller.signal,
            headers: { Accept: "application/json" },
          });

          if (res.status === 404) {
            throw new NotFoundError(url);
          }

          if (RETRYABLE_STATUSES.has(res.status)) {
            // Drain body to free the socket before retrying.
            await res.text().catch(() => undefined);
            if (attempt < MAX_ATTEMPTS) {
              const wait = backoffMs(attempt);
              log.warn("retrying", {
                url,
                status: res.status,
                attempt,
                waitMs: wait,
              });
              await sleep(wait);
              continue;
            }
            throw new NhlApiError(
              `HTTP ${res.status} after ${MAX_ATTEMPTS} attempts`,
              res.status,
              url,
            );
          }

          if (!res.ok) {
            // Non-retryable failure (e.g. 400). Surface as a real error.
            const body = await res.text().catch(() => "<unreadable>");
            throw new NhlApiError(
              `HTTP ${res.status}: ${body.slice(0, 200)}`,
              res.status,
              url,
            );
          }

          return (await res.json()) as T;
        } catch (err) {
          // 404 and our own NhlApiError are not retried; rethrow immediately.
          if (err instanceof NotFoundError || err instanceof NhlApiError) {
            throw err;
          }

          // Network errors and timeouts get retried.
          const isAbort =
            err instanceof Error &&
            (err.name === "AbortError" ||
              (err.message ?? "").includes("aborted"));
          if (attempt < MAX_ATTEMPTS) {
            const wait = backoffMs(attempt);
            log.warn("network error, retrying", {
              url,
              attempt,
              waitMs: wait,
              reason: isAbort ? "timeout" : (err as Error).message,
            });
            await sleep(wait);
            continue;
          }
          throw new NhlApiError(
            `Network error after ${MAX_ATTEMPTS} attempts: ${(err as Error).message}`,
            undefined,
            url,
          );
        } finally {
          clearTimeout(timer);
        }
      }
      // Unreachable; the loop either returns or throws.
      throw new NhlApiError(`Exhausted retries: ${url}`, undefined, url);
    });
  }

  /**
   * Returns the list of season IDs the API knows about.
   * Each entry is an 8-digit number like 20242025.
   * Useful as a source of truth for "what seasons exist?"
   */
  async getSeasons(): Promise<number[]> {
    return this.request<SeasonListResponse>("/season");
  }

  /**
   * Standings for a given date. We use this to discover which teams
   * existed and were active during a season. Pass an ISO date inside
   * the season (e.g. "2025-01-15" for the 2024-25 season).
   */
  async getStandings(date: string): Promise<StandingsResponse> {
    return this.request<StandingsResponse>(`/standings/${date}`);
  }

  /**
   * Current standings - useful for finding the present-day active teams.
   */
  async getStandingsNow(): Promise<StandingsResponse> {
    return this.request<StandingsResponse>("/standings/now");
  }

  /**
   * Schedule for a single team for a single season. Returns every game
   * (preseason, regular, playoff) the team played.
   * @param teamAbbrev e.g. "TOR"
   * @param season e.g. 20242025
   */
  async getClubSchedule(
    teamAbbrev: string,
    season: number,
  ): Promise<ClubScheduleResponse> {
    return this.request<ClubScheduleResponse>(
      `/club-schedule-season/${teamAbbrev}/${season}`,
    );
  }

  /**
   * Boxscore for a single game. Returns the raw JSON shape - the parse
   * phase is responsible for extracting structured data from it.
   * Typed as `unknown` because the schema varies across eras and the
   * parser does its own validation.
   */
  async getBoxscore(gameId: number): Promise<unknown> {
    return this.request<unknown>(`/gamecenter/${gameId}/boxscore`);
  }

  /**
   * Player landing page - biographical and current-status info.
   * Used by the players phase to enrich the stubs created during parse.
   */
  async getPlayerLanding(playerId: number): Promise<unknown> {
    return this.request<unknown>(`/player/${playerId}/landing`);
  }

  /**
   * Play-by-play for a single game. Returns the raw JSON - the pbp-parse
   * phase extracts goal events from it.
   * Typed as `unknown` for the same reason as getBoxscore.
   */
  async getPlayByPlay(gameId: number): Promise<unknown> {
    return this.request<unknown>(`/gamecenter/${gameId}/play-by-play`);
  }

  /**
   * Expose limiter stats for monitoring during long scrapes.
   */
  getStats(): { running: number; queued: number; done: number } {
    const counts = this.limiter.counts();
    return {
      running: counts.RUNNING ?? 0,
      queued: counts.QUEUED ?? 0,
      done: counts.DONE ?? 0,
    };
  }

  /**
   * Wait for all queued requests to finish. Call before process exit.
   */
  async drain(): Promise<void> {
    await this.limiter.stop({ dropWaitingJobs: false });
  }
}