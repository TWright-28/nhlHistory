/**
 * Phase 4: Edges.
 *
 * Runs every edge builder in turn. Each builder's rebuildSql statements
 * execute in a single transaction so the rebuild is atomic - if any
 * step fails, we roll back and the old data stays intact.
 *
 * CLI:
 *   npm run scrape -- edges                   # build all edge types
 *   npm run scrape -- edges --type teammate   # just one type
 *
 * Idempotent by design - each builder's first statement is DELETE.
 *
 * NOTE: this is a full rebuild every time. For the PoC and historical
 * scrape this is correct. Once we're in "daily ingest" mode we'll want
 * incremental updates (only rebuild edges touched by yesterday's games),
 * but that's a future-phase optimization. Full rebuild at our scale
 * takes seconds.
 */
import { withTransaction } from "../db.js";
import { builders, type EdgeBuilder } from "../edges/index.js";
import { createLogger } from "../log.js";

const log = createLogger("edges");

interface EdgesOptions {
  /** Run only one edge type. Omit to run all. */
  type?: string;
}

async function runBuilder(builder: EdgeBuilder): Promise<{
  ms: number;
  edgeRowCount: number;
  seasonRowCount: number;
}> {
  const started = Date.now();

  let edgeRowCount = 0;
  let seasonRowCount = 0;

  await withTransaction(async (tx) => {
    for (const sql of builder.rebuildSql) {
      const stepStart = Date.now();
      const result = await tx.query(sql);
      log.info("step done", {
        type: builder.edgeType,
        ms: Date.now() - stepStart,
        rowCount: result.rowCount ?? 0,
      });
    }

    // After commit-prep, capture counts for the summary log.
    const edgeRes = await tx.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM edges WHERE edge_type = $1`,
      [builder.edgeType],
    );
    const seasonRes = await tx.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM edge_seasons WHERE edge_type = $1`,
      [builder.edgeType],
    );
    edgeRowCount = Number.parseInt(edgeRes.rows[0]?.n ?? "0", 10);
    seasonRowCount = Number.parseInt(seasonRes.rows[0]?.n ?? "0", 10);
  });

  return {
    ms: Date.now() - started,
    edgeRowCount,
    seasonRowCount,
  };
}

export async function buildEdges(options: EdgesOptions = {}): Promise<void> {
  const targets = options.type
    ? builders.filter((b) => b.edgeType === options.type)
    : builders;

  if (targets.length === 0) {
    throw new Error(
      `No builder matches --type ${options.type}. ` +
        `Available: ${builders.map((b) => b.edgeType).join(", ")}`,
    );
  }

  log.info("edges start", { types: targets.map((b) => b.edgeType) });

  for (const builder of targets) {
    log.info("builder start", {
      type: builder.edgeType,
      displayName: builder.displayName,
    });
    try {
      const { ms, edgeRowCount, seasonRowCount } = await runBuilder(builder);
      log.info("builder done", {
        type: builder.edgeType,
        ms,
        edges: edgeRowCount,
        seasonRows: seasonRowCount,
      });
    } catch (err) {
      log.error("builder failed", {
        type: builder.edgeType,
        message: (err as Error).message,
      });
      // Continue with other builders rather than aborting the whole run.
      // Each builder is independent.
    }
  }

  log.info("edges done");
}