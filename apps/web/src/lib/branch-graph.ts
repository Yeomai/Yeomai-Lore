import type { BranchSummary, RevisionSummary } from "@lore-portal/shared";
import { buildCommitGraph, type CommitGraphRow } from "./commit-graph";

export const BRANCH_GRAPH_NODE_GAP = 44;
export const BRANCH_GRAPH_LANE_HEIGHT = 52;
export const BRANCH_GRAPH_PADDING = 54;
export const BRANCH_GRAPH_MAIN_COLOR = "#B49A3B";
export const BRANCH_GRAPH_BRANCH_COLOR = "#2F944C";

export interface BranchGraphNode extends CommitGraphRow {
  x: number;
  y: number;
  nodeColor: string;
  isCurrent: boolean;
  isBranchingPoint: boolean;
  isMergingPoint: boolean;
}

export interface BranchGraphEdge {
  from: BranchGraphNode;
  to: BranchGraphNode;
  path: string;
  color: string;
}

export interface BranchGraphLabel {
  branchId: string;
  name: string;
  x: number;
  y: number;
  width: number;
  connectorLength: number;
  isCurrent: boolean;
  color: string;
  originPath: string | null;
}

export interface BranchGraphDate {
  key: string;
  label: string;
  dateMs: number;
  minX: number;
  maxX: number;
}

export interface BranchGraphLayout {
  nodes: BranchGraphNode[];
  edges: BranchGraphEdge[];
  labels: BranchGraphLabel[];
  dates: BranchGraphDate[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function assignBranchLanes(
  branches: BranchSummary[],
  currentBranch: string,
): Map<string, number> {
  const byId = new Map(branches.map((branch) => [branch.id, branch]));
  const children = new Map<string, BranchSummary[]>();
  for (const branch of branches) {
    if (!branch.parentBranchId || !byId.has(branch.parentBranchId)) continue;
    const siblings = children.get(branch.parentBranchId) ?? [];
    siblings.push(branch);
    children.set(branch.parentBranchId, siblings);
  }
  for (const siblings of children.values()) {
    siblings.sort((left, right) => left.name.localeCompare(right.name));
  }

  const lanes = new Map<string, number>();
  const visit = (branch: BranchSummary) => {
    if (lanes.has(branch.id)) return;
    lanes.set(branch.id, lanes.size);
    for (const child of children.get(branch.id) ?? []) visit(child);
  };
  const roots = branches
    .filter(
      (branch) =>
        !branch.parentBranchId || !byId.has(branch.parentBranchId),
    )
    .sort((left, right) => {
      if (left.name === currentBranch) return -1;
      if (right.name === currentBranch) return 1;
      return left.name.localeCompare(right.name);
    });
  for (const root of roots) visit(root);
  for (const branch of branches) visit(branch);
  return lanes;
}

function edgePath(from: BranchGraphNode, to: BranchGraphNode): string {
  if (from.y === to.y) {
    return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }
  const direction = Math.sign(to.x - from.x);
  const bend = Math.min(BRANCH_GRAPH_NODE_GAP / 2, Math.abs(to.x - from.x) / 3);
  const first = from.x + direction * bend;
  const last = to.x - direction * bend;
  return [
    `M ${from.x} ${from.y}`,
    `L ${first} ${from.y}`,
    `C ${first + direction * bend} ${from.y}, ${last - direction * bend} ${to.y}, ${last} ${to.y}`,
    `L ${to.x} ${to.y}`,
  ].join(" ");
}

function originPath(
  parent: BranchGraphNode,
  labelX: number,
  laneY: number,
): string {
  const direction = Math.sign(laneY - parent.y) || 1;
  const elbowX = parent.x + BRANCH_GRAPH_NODE_GAP * 0.6;
  const radius = 10;
  return [
    `M ${parent.x} ${parent.y}`,
    `L ${elbowX - radius} ${parent.y}`,
    `Q ${elbowX} ${parent.y}, ${elbowX} ${parent.y + direction * radius}`,
    `L ${elbowX} ${laneY - direction * radius}`,
    `Q ${elbowX} ${laneY}, ${elbowX + radius} ${laneY}`,
    `L ${labelX} ${laneY}`,
  ].join(" ");
}

export function buildBranchGraph(
  revisions: RevisionSummary[],
  branches: BranchSummary[],
  locale: string,
  currentBranch: string,
): BranchGraphLayout {
  const rows = buildCommitGraph(revisions);
  const branchLanes = assignBranchLanes(branches, currentBranch);
  const rootBranchId = branches.find(
    (branch) => !branch.parentBranchId,
  )?.id;
  const currentTip = branches.find(
    (branch) => branch.name === currentBranch,
  )?.latest;
  const branchPointRevisions = new Set(
    branches.flatMap((branch) =>
      branch.parentRevision ? [branch.parentRevision] : [],
    ),
  );
  const oldestByBranch = new Map<string, string>();
  for (const row of rows) oldestByBranch.set(row.branchId, row.signature);
  const labelWidthByBranch = new Map(
    branches.map((branch) => [
      branch.id,
      Math.max(46, branch.name.length * 7 + 20) +
        (branch.name === currentBranch ? 16 : 0),
    ]),
  );
  const labelGapByParent = new Map<string, number>();
  for (const branch of branches) {
    if (!branch.parentBranchId) continue;
    labelGapByParent.set(
      branch.parentBranchId,
      Math.max(
        labelGapByParent.get(branch.parentBranchId) ?? 0,
        labelWidthByBranch.get(branch.id) ?? 46,
      ),
    );
  }
  const xBySignature = new Map<string, number>();
  const parentsWithLabelGap = new Set<string>();
  let nextX = 0;
  for (const row of [...rows].reverse()) {
    const branch = branches.find((candidate) => candidate.id === row.branchId);
    if (
      branch?.parentRevision &&
      branch.parentBranchId &&
      oldestByBranch.get(row.branchId) === row.signature
    ) {
      if (!parentsWithLabelGap.has(branch.parentBranchId)) {
        parentsWithLabelGap.add(branch.parentBranchId);
        nextX +=
          (labelGapByParent.get(branch.parentBranchId) ?? 46) +
          BRANCH_GRAPH_NODE_GAP * 0.6;
      }
    }
    xBySignature.set(row.signature, nextX);
    nextX += BRANCH_GRAPH_NODE_GAP;
  }
  const nodes = rows.map((row) => {
    const lane = branchLanes.get(row.branchId) ?? row.lane;
    return {
      ...row,
      x: xBySignature.get(row.signature) ?? 0,
      y: lane * BRANCH_GRAPH_LANE_HEIGHT,
      nodeColor: BRANCH_GRAPH_BRANCH_COLOR,
      color:
        row.branchId === rootBranchId
          ? BRANCH_GRAPH_MAIN_COLOR
          : BRANCH_GRAPH_BRANCH_COLOR,
      isCurrent: row.signature === currentTip,
      isBranchingPoint: branchPointRevisions.has(row.signature),
      isMergingPoint: row.parents.length > 1,
    };
  });
  const bySignature = new Map(nodes.map((node) => [node.signature, node]));
  const edges = nodes.flatMap((from) =>
    from.parentLanes.flatMap(({ signature }) => {
      const to = bySignature.get(signature);
      const branch = branches.find(
        (candidate) => candidate.id === from.branchId,
      );
      if (
        branch?.parentRevision === signature &&
        oldestByBranch.get(from.branchId) === from.signature
      ) {
        return [];
      }
      return to
        ? [
            {
              from,
              to,
              path: edgePath(from, to),
              color: from.color,
            },
          ]
        : [];
    }),
  );

  const nodesByBranch = new Map<string, BranchGraphNode[]>();
  for (const node of nodes) {
    const branchNodes = nodesByBranch.get(node.branchId) ?? [];
    branchNodes.push(node);
    nodesByBranch.set(node.branchId, branchNodes);
  }
  const labels = branches.flatMap((branch) => {
    const branchNodes = nodesByBranch.get(branch.id);
    if (!branchNodes?.length) return [];
    const oldest = branchNodes.reduce((left, right) =>
      left.x < right.x ? left : right,
    );
    const width = labelWidthByBranch.get(branch.id) ?? 46;
    const parentNode = branch.parentRevision
      ? bySignature.get(branch.parentRevision)
      : undefined;
    const labelLeft = parentNode
      ? parentNode.x + BRANCH_GRAPH_NODE_GAP
      : oldest.x - BRANCH_GRAPH_NODE_GAP - width;
    return [
      {
        branchId: branch.id,
        name: branch.name,
        x: labelLeft + width,
        y: oldest.y,
        width,
        connectorLength: Math.max(
          0,
          oldest.x - (labelLeft + width),
        ),
        isCurrent: branch.name === currentBranch,
        color:
          branch.id === rootBranchId
            ? BRANCH_GRAPH_MAIN_COLOR
            : BRANCH_GRAPH_BRANCH_COLOR,
        originPath:
          parentNode && branch.parentRevision
            ? originPath(parentNode, labelLeft, oldest.y)
            : null,
      },
    ];
  });

  const dateFormatter = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const datesByDay = new Map<
    string,
    { key: string; dateMs: number; minX: number; maxX: number }
  >();
  for (const node of nodes) {
    if (!Number.isFinite(node.timestamp) || node.timestamp <= 0) continue;
    const date = new Date(node.timestamp);
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    const existing = datesByDay.get(key);
    if (existing) {
      existing.minX = Math.min(existing.minX, node.x);
      existing.maxX = Math.max(existing.maxX, node.x);
    } else {
      date.setHours(0, 0, 0, 0);
      datesByDay.set(key, {
        key,
        dateMs: date.getTime(),
        minX: node.x,
        maxX: node.x,
      });
    }
  }

  const xs = [...nodes.map((node) => node.x), ...labels.map((label) => label.x)];
  const ys = [...nodes.map((node) => node.y), ...labels.map((label) => label.y)];
  return {
    nodes,
    edges,
    labels,
    dates: [...datesByDay.values()]
      .sort((left, right) => left.minX - right.minX)
      .map((date) => ({
        ...date,
        label: dateFormatter.format(new Date(date.dateMs)),
      })),
    minX: (xs.length ? Math.min(...xs) : 0) - BRANCH_GRAPH_PADDING,
    maxX: (xs.length ? Math.max(...xs) : 0) + BRANCH_GRAPH_PADDING,
    minY: (ys.length ? Math.min(...ys) : 0) - BRANCH_GRAPH_PADDING,
    maxY: (ys.length ? Math.max(...ys) : 0) + BRANCH_GRAPH_PADDING,
  };
}
