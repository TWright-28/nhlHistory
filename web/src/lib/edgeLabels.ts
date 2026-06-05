/**
 * Human-readable labels for what an edge's weight actually counts.
 *
 * Each edge type measures something different, so a bare "g" or "games"
 * is wrong for most of them. Use these everywhere a connection count or
 * a min-weight filter is shown to the user.
 *
 *   teammate         → games played on the same team
 *   opponent         → games played against each other
 *   goal_assist      → goal feeds (one player assisted the other's goal)
 *   point_connection → goals both players were credited on
 */

/** Full unit, e.g. "302 goal feeds". */
export function connectionUnit(edgeType: string): string {
  switch (edgeType) {
    case "teammate":         return "games together";
    case "opponent":         return "games against";
    case "goal_assist":      return "goal feeds";
    case "point_connection": return "shared goals";
    default:                 return "connections";
  }
}

/** Short unit for tight rows, e.g. "302 feeds". */
export function connectionUnitShort(edgeType: string): string {
  switch (edgeType) {
    case "teammate":         return "games";
    case "opponent":         return "games";
    case "goal_assist":      return "feeds";
    case "point_connection": return "goals";
    default:                 return "connections";
  }
}

/** Label for the minimum-weight filter input. */
export function minFilterLabel(edgeType: string): string {
  switch (edgeType) {
    case "goal_assist":      return "Min goal feeds";
    case "point_connection": return "Min shared goals";
    case "opponent":         return "Min games against";
    default:                 return "Min games together";
  }
}
