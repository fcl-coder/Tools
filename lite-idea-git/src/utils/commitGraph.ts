import type { GitCommit } from '../types/ipc';

const LANE_COLORS = [
  '#3574F0', // IDEA Blue
  '#59A869', // IDEA Green
  '#D97706', // Amber / Orange
  '#8B5CF6', // Purple
  '#0891B2', // Teal
  '#E11D48', // Rose
  '#65A30D', // Lime
  '#9333EA', // Violet
];

export interface GraphSegment {
  fromLane: number;
  toLane: number;
  color: string;
}

export interface CommitGraphRow {
  commit: GitCommit;
  lane: number;
  color: string;
  incoming: GraphSegment[];
  outgoing: GraphSegment[];
  maxLanes: number;
}

/**
 * Computes IntelliJ-style commit graph lanes and connecting edges for each commit row.
 */
export function computeCommitGraph(commits: GitCommit[]): CommitGraphRow[] {
  // activeLanes[i] holds the commit hash currently expected in lane i, or null if free
  let activeLanes: (string | null)[] = [];
  const laneColors = new Map<number, string>();
  let colorSeq = 0;

  const pickColor = (lane: number) => {
    if (!laneColors.has(lane)) {
      laneColors.set(lane, LANE_COLORS[colorSeq++ % LANE_COLORS.length]);
    }
    return laneColors.get(lane)!;
  };

  const rows: CommitGraphRow[] = [];

  for (const commit of commits) {
    // 1. Find if this commit is already expected in one or more active lanes
    const matchingLanes: number[] = [];
    for (let i = 0; i < activeLanes.length; i++) {
      if (activeLanes[i] === commit.hash) {
        matchingLanes.push(i);
      }
    }

    let lane: number;
    if (matchingLanes.length > 0) {
      lane = matchingLanes[0];
    } else {
      // Allocate first free lane or push a new one
      const freeIdx = activeLanes.indexOf(null);
      if (freeIdx !== -1) {
        lane = freeIdx;
      } else {
        lane = activeLanes.length;
        activeLanes.push(null);
      }
      laneColors.set(lane, LANE_COLORS[colorSeq++ % LANE_COLORS.length]);
    }

    const color = pickColor(lane);

    // Build incoming segments (top half of row: from previous row's activeLanes into this commit)
    const incoming: GraphSegment[] = [];
    for (let i = 0; i < activeLanes.length; i++) {
      const expected = activeLanes[i];
      if (!expected) continue;
      if (expected === commit.hash) {
        incoming.push({ fromLane: i, toLane: lane, color: pickColor(i) });
      } else {
        incoming.push({ fromLane: i, toLane: i, color: pickColor(i) });
      }
    }

    // Clear all lanes that pointed to this commit
    for (const ml of matchingLanes) {
      activeLanes[ml] = null;
    }

    // Build outgoing segments (bottom half of row: from this commit to its parents)
    const outgoing: GraphSegment[] = [];
    // Pass-through lanes for other active branches
    for (let i = 0; i < activeLanes.length; i++) {
      if (activeLanes[i]) {
        outgoing.push({ fromLane: i, toLane: i, color: pickColor(i) });
      }
    }

    const parents = commit.parents;
    if (parents.length > 0) {
      // First parent stays in `lane` unless already tracked in another lane
      const p0 = parents[0];
      const existingP0 = activeLanes.indexOf(p0);
      if (existingP0 !== -1) {
        outgoing.push({ fromLane: lane, toLane: existingP0, color });
      } else {
        activeLanes[lane] = p0;
        laneColors.set(lane, color);
        outgoing.push({ fromLane: lane, toLane: lane, color });
      }

      // Secondary parents (merges) branch out to existing lane or a free lane
      for (let pIdx = 1; pIdx < parents.length; pIdx++) {
        const parentHash = parents[pIdx];
        let targetLane = activeLanes.indexOf(parentHash);
        if (targetLane === -1) {
          const freeIdx = activeLanes.indexOf(null);
          if (freeIdx !== -1) {
            targetLane = freeIdx;
          } else {
            targetLane = activeLanes.length;
            activeLanes.push(null);
          }
          activeLanes[targetLane] = parentHash;
          laneColors.set(targetLane, LANE_COLORS[colorSeq++ % LANE_COLORS.length]);
        }
        outgoing.push({
          fromLane: lane,
          toLane: targetLane,
          color: pickColor(targetLane),
        });
      }
    }

    // Trim trailing null lanes to keep graph compact
    while (activeLanes.length > 0 && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop();
    }

    const maxLanes = Math.max(
      lane + 1,
      activeLanes.length,
      ...incoming.map((s) => Math.max(s.fromLane, s.toLane) + 1),
      ...outgoing.map((s) => Math.max(s.fromLane, s.toLane) + 1)
    );

    rows.push({
      commit,
      lane,
      color,
      incoming,
      outgoing,
      maxLanes,
    });
  }

  return rows;
}
