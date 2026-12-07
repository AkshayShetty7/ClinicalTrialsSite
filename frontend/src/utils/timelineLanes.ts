/** Width of one timeline label (px). Keep in sync with `.cdp-timeline-node` in cdp.css. */
export const TIMELINE_NODE_WIDTH = 110;
/** Breathing room kept between two labels on the same lane (px). */
const LABEL_GAP = 8;

/**
 * Puts each milestone label on a vertical lane so labels on the same side of
 * the track never overlap (UI-042). A milestone takes the first lane where it
 * is far enough from EVERY earlier label already on that lane, so three or more
 * milestones bunched together fan out onto lanes 0, 1, 2 ... instead of
 * falling back onto a lane that is still occupied.
 *
 * `positions` are the milestone x-positions in px along the timeline; `sides`
 * says which side of the track each label sits on.
 */
export function assignTimelineLanes(
  positions: number[],
  sides: ("above" | "below")[],
  nodeWidth: number = TIMELINE_NODE_WIDTH,
): number[] {
  const minDistance = nodeWidth + LABEL_GAP;
  const taken: Record<string, { x: number; lane: number }[]> = { above: [], below: [] };
  return positions.map((x, i) => {
    const placed = taken[sides[i]];
    let lane = 0;
    while (placed.some((p) => p.lane === lane && Math.abs(x - p.x) < minDistance)) lane++;
    placed.push({ x, lane });
    return lane;
  });
}