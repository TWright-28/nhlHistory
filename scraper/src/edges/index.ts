/**
 * Edge builder registry.
 *
 * Each edge type is a separate module exposing the same interface.
 * Adding a new edge type later = drop in a new file + add to `builders`.
 *
 * Every builder produces two outputs:
 *   - rebuildSql:        replaces ALL rows for this edge_type in `edges`
 *                        and `edge_seasons`.
 *   - rebuildSeasonSql:  variant that only rebuilds rows touching a
 *                        specific season. (Future use - not wired up yet.)
 *
 * The orchestrator (in phases/edges.ts) calls these, wrapped in a
 * transaction so the rebuild is atomic.
 */
import { teammateBuilder } from "./teammate.js";
import { opponentBuilder } from "./opponent.js";
import { goalAssistBuilder } from "./goal-assist.js";
import { pointConnectionBuilder } from "./point-connection.js";

export interface EdgeBuilder {
  /** Matches edge_types.edge_type. */
  readonly edgeType: string;
  /** Human-readable label for logs. */
  readonly displayName: string;
  /**
   * SQL statements that, run in order in a transaction, produce a fresh
   * `edges` and `edge_seasons` population for this edge type.
   *
   * Convention: the first statement DELETEs existing rows; the rest INSERT.
   */
  readonly rebuildSql: readonly string[];
}

export const builders: readonly EdgeBuilder[] = [
  teammateBuilder,
  opponentBuilder,
  goalAssistBuilder,
  pointConnectionBuilder,
];
