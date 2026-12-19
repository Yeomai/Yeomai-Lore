// SPDX-FileCopyrightText: 2026 Epic Games, Inc.
// SPDX-License-Identifier: MIT
// Adapted from @lore-vcs/branch-visualizer 2.3.1.

import type { BranchSummary, RevisionSummary } from "@lore-portal/shared";

// Ported from @lore-vcs/branch-visualizer's graphLayout/edgePath.
export const BRANCH_GRAPH_NODE_GAP = 40;
export const BRANCH_GRAPH_LANE_HEIGHT = 48;
export const BRANCH_GRAPH_NODE_RADIUS = 12;
export const BRANCH_GRAPH_CAPSULE_WIDTH = 44;
export const BRANCH_GRAPH_CAPSULE_HEIGHT = 24;
export const BRANCH_GRAPH_LABEL_SLOTS = 3;
export const BRANCH_GRAPH_LABEL_MAX_WIDTH = 88;
export const BRANCH_GRAPH_BRANCH_COLOR = "#2F944C";
export const BRANCH_GRAPH_MAIN_COLOR = "#3F72C6";

const CURVE_RADIUS = 10;
const S_SHAPE_Y_OFFSET = BRANCH_GRAPH_NODE_GAP / 2;
const LABEL_MARGIN = 4;
const PILL_WIDTH = 44;
const ZERO_REVISION = "0".repeat(64);

export type BranchGraphEdgeShape = "l-shape" | "s-shape";

export interface BranchGraphRevisionNode extends RevisionSummary {
  id: string;
  type: "revision";
  x: number;
  y: number;
  lane: number;
  isCurrent: boolean;
  isBranchingPoint: boolean;
  isMergingPoint: boolean;
  color: string;
  innerColor: string;
  authorInitial: string;
}

export interface BranchGraphLabelNode {
  id: string;
  type: "branch-label";
  branchId: string;
  name: string;
  x: number;
  y: number;
  lane: number;
}

export type BranchGraphNode =
  | BranchGraphRevisionNode
  | BranchGraphLabelNode;

export interface BranchGraphEdge {
  id: string;
  fromId: string;
  toId: string;
  ownerBranchId: string;
  shape: BranchGraphEdgeShape;
  path: string;
  color: string;
  isMergeEdge: boolean;
}

export interface BranchGraphLabel {
  branchId: string;
  name: string;
  x: number;
  y: number;
  maxWidth: number;
  isCurrent: boolean;
  color: string;
}

export interface BranchGraphDate {
  key: string;
  label: string;
  dateMs: number;
  minX: number;
  maxX: number;
}

export interface BranchGraphArchiveIcon {
  anchorNodeId: string;
  branchIds: string[];
  x: number;
  y: number;
}

export interface BranchGraphLayout {
  nodes: BranchGraphNode[];
  nodeById: Map<string, BranchGraphNode>;
  edges: BranchGraphEdge[];
  staticLabels: BranchGraphLabel[];
  archiveIcons: BranchGraphArchiveIcon[];
  dates: BranchGraphDate[];
  branchLanes: Map<string, number>;
  branchLaneY: Map<string, number>;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface ResolvedParent {
  revisionId: string;
  viaSpineOnly: boolean;
}

interface AnchorInfo {
  kind: "revision" | "label";
  id: string;
}

export function stringToColor(input = "default"): string {
  let hash = 5381;
  for (const byte of new TextEncoder().encode(input)) {
    hash = (hash << 5) + hash + byte;
    hash >>>= 0;
  }

  let hue =
    (hash & 0xff) ^
    ((hash >> 8) & 0xff) ^
    ((hash >> 16) & 0xff) ^
    ((hash >> 24) & 0xff);
  if (hue === 255) hue = 0;
  const saturation = (128 + ((hash >> 8) & 0x7f)) / 255;
  const value = 128 + ((hash >> 16) & 0x7f) / 2;
  hue = (hue / 255) * 360;
  const chroma = (value / 255) * saturation;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const match = value / 255 - chroma;
  const [red, green, blue] =
    hue < 60
      ? [chroma, x, 0]
      : hue < 120
        ? [x, chroma, 0]
        : hue < 180
          ? [0, chroma, x]
          : hue < 240
            ? [0, x, chroma]
            : hue < 300
              ? [x, 0, chroma]
              : [chroma, 0, x];
  const hex = (channel: number) =>
    Math.round((channel + match) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${hex(red)}${hex(green)}${hex(blue)}`;
}

export function normalizeAuthorIdentity(value: string | undefined): {
  key: string;
  initial: string;
} {
  const input = value?.trim() ?? "";
  const email = input.match(/<([^>]+)>/)?.[1]?.trim().toLowerCase();
  const name = input.replace(/<[^>]+>/g, "").trim();
  const key = email || (input.includes("@") ? input.toLowerCase() : name.toLowerCase());
  return {
    key: key || "unknown",
    initial: (name || email || "?").charAt(0).toUpperCase(),
  };
}

const isEmptyRevision = (revisionId: string | undefined) =>
  !revisionId || revisionId === ZERO_REVISION;

const isPersonal = (branch: BranchSummary) =>
  branch.category === "personal";

const isDefault = (branch: BranchSummary) =>
  branch.name === "main" || branch.name === "master";

const labelNodeId = (branchId: string) => `label:${branchId}`;

function orderBranches(branches: BranchSummary[]): BranchSummary[] {
  const nonPersonal: BranchSummary[] = [];
  const personalByParent = new Map<string, BranchSummary[]>();
  for (const branch of branches) {
    if (isPersonal(branch) && branch.parentBranchId) {
      const siblings = personalByParent.get(branch.parentBranchId) ?? [];
      siblings.push(branch);
      personalByParent.set(branch.parentBranchId, siblings);
    } else {
      nonPersonal.push(branch);
    }
  }
  nonPersonal.sort((left, right) => {
    if (isDefault(left)) return -1;
    if (isDefault(right)) return 1;
    return Number(left.created ?? 0) - Number(right.created ?? 0);
  });
  for (const siblings of personalByParent.values()) {
    siblings.sort(
      (left, right) =>
        Number(left.created ?? 0) - Number(right.created ?? 0),
    );
  }
  const ordered: BranchSummary[] = [];
  for (const branch of nonPersonal) {
    ordered.push(branch);
    ordered.push(...(personalByParent.get(branch.id) ?? []));
  }
  return ordered;
}

function visibleAncestor(
  branch: BranchSummary,
  branchesById: Map<string, BranchSummary>,
): BranchSummary | undefined {
  for (const id of branch.ancestors ?? []) {
    if (id === branch.id) continue;
    const ancestor = branchesById.get(id);
    if (ancestor && !ancestor.deleted) return ancestor;
  }
  const parent = branch.parentBranchId
    ? branchesById.get(branch.parentBranchId)
    : undefined;
  return parent && !parent.deleted ? parent : undefined;
}

function resolveOneParentChain(
  parentId: string | undefined,
  revisionsById: Map<string, RevisionSummary>,
  branchesById: Map<string, BranchSummary>,
  resolvedBranches: Set<string>,
  visitedRevisions: Set<string>,
  arrivedViaMergeParent: boolean,
  spineOnly: boolean,
): ResolvedParent[] {
  if (isEmptyRevision(parentId) || visitedRevisions.has(parentId!)) {
    return [];
  }
  const parent = revisionsById.get(parentId!);
  if (!parent) return [];
  visitedRevisions.add(parent.signature);
  const parentBranch = branchesById.get(parent.branchId);
  if (!parentBranch) {
    return parent.parents.flatMap((id, index) =>
      resolveOneParentChain(
        id,
        revisionsById,
        branchesById,
        resolvedBranches,
        visitedRevisions,
        index > 0,
        spineOnly && index === 0,
      ),
    );
  }
  if (parentBranch.deleted) {
    return parent.parents.flatMap((id, index) =>
      resolveOneParentChain(
        id,
        revisionsById,
        branchesById,
        resolvedBranches,
        visitedRevisions,
        index > 0,
        spineOnly && index === 0,
      ),
    );
  }
  if (resolvedBranches.has(parentBranch.id)) {
    return arrivedViaMergeParent
      ? [{ revisionId: parent.signature, viaSpineOnly: spineOnly }]
      : [];
  }
  resolvedBranches.add(parentBranch.id);
  return [{ revisionId: parent.signature, viaSpineOnly: spineOnly }];
}

function dedupeLatestPerBranch(
  parents: ResolvedParent[],
  revisionsById: Map<string, RevisionSummary>,
): ResolvedParent[] {
  if (parents.length <= 1) return parents;
  const latestIndex = new Map<string, number>();
  parents.forEach((parent, index) => {
    const revision = revisionsById.get(parent.revisionId);
    if (revision) latestIndex.set(revision.branchId, index);
  });
  const kept = new Set(latestIndex.values());
  return parents.filter((_, index) => kept.has(index));
}

function extendVisitedWithSameBranchAncestry(
  startRevisionId: string,
  branchId: string,
  revisionsById: Map<string, RevisionSummary>,
  visitedRevisions: Set<string>,
) {
  const start = revisionsById.get(startRevisionId);
  if (!start) return;
  let cursor = start.parents[0];
  while (!isEmptyRevision(cursor)) {
    if (visitedRevisions.has(cursor!)) return;
    const revision = revisionsById.get(cursor!);
    if (!revision) return;
    visitedRevisions.add(revision.signature);
    if (revision.branchId !== branchId) return;
    cursor = revision.parents[0];
  }
}

function resolveRenderableParents(
  parentIds: string[],
  revisionsById: Map<string, RevisionSummary>,
  branchesById: Map<string, BranchSummary>,
): ResolvedParent[] {
  const resolvedBranches = new Set<string>();
  const visitedRevisions = new Set<string>();
  const resolved: ResolvedParent[] = [];
  parentIds.forEach((parentId, index) => {
    const walked = resolveOneParentChain(
      parentId,
      revisionsById,
      branchesById,
      resolvedBranches,
      visitedRevisions,
      index > 0,
      index === 0,
    );
    const emitted =
      index === 0
        ? walked
        : dedupeLatestPerBranch(walked, revisionsById);
    resolved.push(...emitted);
    for (const parent of emitted) {
      const targetBranchId =
        revisionsById.get(parent.revisionId)?.branchId;
      if (targetBranchId) {
        extendVisitedWithSameBranchAncestry(
          parent.revisionId,
          targetBranchId,
          revisionsById,
          visitedRevisions,
        );
      }
    }
  });
  return resolved;
}

function resolveButtonAnchor(
  branch: BranchSummary,
  nodeById: Map<string, BranchGraphNode>,
  branchesById: Map<string, BranchSummary>,
): string | undefined {
  const ancestor = visibleAncestor(branch, branchesById);
  if (!ancestor) return undefined;
  if (
    branch.parentRevision &&
    nodeById.get(branch.parentRevision)?.type === "revision" &&
    nodeById.get(branch.parentRevision)?.branchId === ancestor.id
  ) {
    return branch.parentRevision;
  }
  const ancestorLabelId = labelNodeId(ancestor.id);
  return nodeById.has(ancestorLabelId) ? ancestorLabelId : undefined;
}

function topologicalLabels(
  branches: BranchSummary[],
  branchesById: Map<string, BranchSummary>,
): BranchSummary[] {
  const candidates = branches.filter(
    (branch) =>
      branch.parentBranchId && branch.parentBranchId !== branch.id,
  );
  const candidatesById = new Map(
    candidates.map((branch) => [branch.id, branch]),
  );
  const sorted: BranchSummary[] = [];
  const processed = new Set<string>();
  const visit = (branch: BranchSummary) => {
    if (processed.has(branch.id)) return;
    processed.add(branch.id);
    const ancestor = visibleAncestor(branch, branchesById);
    const candidateAncestor = ancestor
      ? candidatesById.get(ancestor.id)
      : undefined;
    if (candidateAncestor && candidateAncestor.id !== branch.id) {
      visit(candidateAncestor);
    }
    sorted.push(branch);
  };
  for (const branch of candidates) {
    visit(branch);
  }
  return sorted;
}

function revisionEdgePath(
  from: BranchGraphRevisionNode,
  to: BranchGraphRevisionNode,
  shape: BranchGraphEdgeShape,
): string {
  if (from.lane === to.lane) {
    return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }
  const horizontalDirection = to.x - from.x >= 0 ? 1 : -1;
  const verticalDirection = to.y - from.y >= 0 ? 1 : -1;
  if (verticalDirection < 0) {
    if (shape === "s-shape") {
      const signedRadius = verticalDirection * CURVE_RADIUS;
      const runY = from.y - S_SHAPE_Y_OFFSET;
      return [
        `M ${from.x} ${from.y}`,
        `V ${runY - signedRadius}`,
        `A ${signedRadius} ${signedRadius} 0 0 0 ${from.x + signedRadius} ${runY}`,
        `H ${to.x - signedRadius}`,
        `A ${signedRadius} ${signedRadius} 0 0 1 ${to.x} ${runY + signedRadius}`,
        `V ${to.y}`,
      ].join(" ");
    }
    return [
      `M ${from.x} ${from.y}`,
      `L ${to.x - horizontalDirection * CURVE_RADIUS} ${from.y}`,
      `Q ${to.x} ${from.y}, ${to.x} ${from.y + verticalDirection * CURVE_RADIUS}`,
      `L ${to.x} ${to.y}`,
    ].join(" ");
  }
  return [
    `M ${from.x} ${from.y}`,
    `L ${from.x} ${to.y - verticalDirection * CURVE_RADIUS}`,
    `Q ${from.x} ${to.y}, ${from.x + horizontalDirection * CURVE_RADIUS} ${to.y}`,
    `L ${to.x} ${to.y}`,
  ].join(" ");
}

function labelEdgePath(
  from: BranchGraphNode,
  to: BranchGraphNode,
): string {
  if (from.lane === to.lane) {
    return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }
  const horizontalDirection = to.x - from.x >= 0 ? 1 : -1;
  const verticalDirection = to.y - from.y >= 0 ? 1 : -1;
  if (verticalDirection < 0) {
    return [
      `M ${from.x} ${from.y}`,
      `L ${to.x - horizontalDirection * CURVE_RADIUS} ${from.y}`,
      `Q ${to.x} ${from.y}, ${to.x} ${from.y + verticalDirection * CURVE_RADIUS}`,
      `L ${to.x} ${to.y}`,
    ].join(" ");
  }
  return [
    `M ${from.x} ${from.y}`,
    `L ${from.x} ${to.y - verticalDirection * CURVE_RADIUS}`,
    `Q ${from.x} ${to.y}, ${from.x + horizontalDirection * CURVE_RADIUS} ${to.y}`,
    `L ${to.x} ${to.y}`,
  ].join(" ");
}

function assignBranchLanesByExtent(
  orderedBranches: BranchSummary[],
  nodes: BranchGraphNode[],
  renderedRevisions: RevisionSummary[],
  resolvedParents: Map<string, ResolvedParent[]>,
  allBranchesById: Map<string, BranchSummary>,
): Map<string, number> {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const extents = new Map<string, { minX: number; maxX: number }>();
  const absorb = (branchId: string, x: number) => {
    const extent = extents.get(branchId);
    if (!extent) {
      extents.set(branchId, { minX: x, maxX: x });
      return;
    }
    extent.minX = Math.min(extent.minX, x);
    extent.maxX = Math.max(extent.maxX, x);
  };

  for (const node of nodes) absorb(node.branchId, node.x);
  for (const revision of renderedRevisions) {
    const child = nodeById.get(revision.signature);
    if (!child) continue;
    for (const parent of resolvedParents.get(revision.signature) ?? []) {
      const parentNode = nodeById.get(parent.revisionId);
      if (!parentNode) continue;
      absorb(child.branchId, parentNode.x);
      if (parentNode.branchId !== child.branchId) {
        absorb(parentNode.branchId, child.x);
      }
    }
  }
  for (const branch of orderedBranches) {
    const anchorId = resolveButtonAnchor(
      branch,
      nodeById,
      allBranchesById,
    );
    const anchor = anchorId ? nodeById.get(anchorId) : undefined;
    if (!anchor) continue;
    absorb(branch.id, anchor.x);
    const labelNode = nodeById.get(labelNodeId(branch.id));
    if (labelNode && labelNode.branchId !== anchor.branchId) {
      absorb(anchor.branchId, labelNode.x);
    }
  }

  const lanes = new Map<string, number>();
  const placeable = orderedBranches.flatMap((branch, order) => {
    const extent = extents.get(branch.id);
    if (!extent) {
      lanes.set(branch.id, 0);
      return [];
    }
    return [{ branch, extent, order }];
  });
  const occupantMaxX: number[] = [];
  const defaultIndex = placeable.findIndex(({ branch }) => isDefault(branch));
  if (defaultIndex >= 0) {
    const [pinned] = placeable.splice(defaultIndex, 1);
    if (!pinned) return lanes;
    lanes.set(pinned.branch.id, 0);
    occupantMaxX[0] = Number.POSITIVE_INFINITY;
  }
  placeable.sort((left, right) =>
    left.extent.minX === right.extent.minX
      ? left.order - right.order
      : left.extent.minX - right.extent.minX,
  );
  const unplaced = new Map(placeable.map((entry) => [entry.branch.id, entry]));
  const laidOutIds = new Set(placeable.map((entry) => entry.branch.id));
  const minimumReuseGap = BRANCH_GRAPH_NODE_GAP * BRANCH_GRAPH_LABEL_SLOTS;

  const place = ({
    branch,
    extent,
  }: (typeof placeable)[number]) => {
    if (lanes.has(branch.id) || !unplaced.has(branch.id)) return;
    unplaced.delete(branch.id);
    const ancestor = visibleAncestor(branch, allBranchesById);
    const pendingParent = ancestor ? unplaced.get(ancestor.id) : undefined;
    if (pendingParent) place(pendingParent);
    const parentLane =
      ancestor && laidOutIds.has(ancestor.id)
        ? lanes.get(ancestor.id)
        : undefined;
    const highWater = occupantMaxX.length;
    let chosen = highWater;
    for (
      let lane = parentLane === undefined ? 0 : parentLane + 1;
      lane < highWater;
      lane += 1
    ) {
      if ((occupantMaxX[lane] ?? -Infinity) + minimumReuseGap < extent.minX) {
        chosen = lane;
        break;
      }
    }
    lanes.set(branch.id, chosen);
    occupantMaxX[chosen] = extent.maxX;
  };
  for (const entry of placeable) place(entry);
  return lanes;
}

export function computeBranchGraphLabels(
  layout: BranchGraphLayout,
  branches: BranchSummary[],
  currentBranch: string,
  labelInterval: number,
): BranchGraphLabel[] {
  const branchById = new Map(branches.map((branch) => [branch.id, branch]));
  const revisionsByBranch = new Map<string, BranchGraphRevisionNode[]>();
  for (const node of layout.nodes) {
    if (node.type !== "revision") continue;
    const nodes = revisionsByBranch.get(node.branchId) ?? [];
    nodes.push(node);
    revisionsByBranch.set(node.branchId, nodes);
  }
  const labels: BranchGraphLabel[] = [];
  for (const [branchId, branchNodes] of revisionsByBranch) {
    const branch = branchById.get(branchId);
    if (!branch) continue;
    const ordered = [...branchNodes].sort((left, right) => left.x - right.x);
    if (ordered.length < 2) continue;
    const gaps = ordered.slice(0, -1).map((node, index) => {
      const next = ordered[index + 1]!;
      const halfExtent = Math.max(
        node.isBranchingPoint && node.isMergingPoint
          ? PILL_WIDTH / 2
          : BRANCH_GRAPH_NODE_RADIUS,
        next.isBranchingPoint && next.isMergingPoint
          ? PILL_WIDTH / 2
          : BRANCH_GRAPH_NODE_RADIUS,
      );
      return {
        x: (node.x + next.x) / 2,
        width: next.x - node.x,
        halfExtent,
      };
    });
    const targets: number[] = [];
    let target = ordered[0]!.x + labelInterval / 2;
    const lastX = ordered.at(-1)!.x;
    while (target <= lastX) {
      targets.push(target);
      target += labelInterval;
    }
    const selected = new Set<number>();
    for (const targetX of targets) {
      const candidates = gaps.filter(
        (gap) => Math.abs(gap.x - targetX) <= labelInterval / 2,
      );
      candidates.sort(
        (left, right) =>
          right.width - left.width ||
          Math.abs(left.x - targetX) - Math.abs(right.x - targetX),
      );
      if (candidates[0]) selected.add(candidates[0].x);
    }
    if (selected.size && gaps.at(-1)) selected.add(gaps.at(-1)!.x);
    for (const x of selected) {
      const gap = gaps.find((candidate) => candidate.x === x);
      if (!gap) continue;
      const maxWidth =
        gap.width - gap.halfExtent * 2 - LABEL_MARGIN * 2;
      if (maxWidth <= 0) continue;
      labels.push({
        branchId,
        name: branch.name,
        x,
        y: ordered[0]!.y,
        maxWidth,
        isCurrent: branch.name === currentBranch,
        color: stringToColor(branchId),
      });
    }
  }
  return labels;
}

export function buildBranchGraph(
  revisions: RevisionSummary[],
  branches: BranchSummary[],
  locale: string,
  currentBranch: string,
  visibleBranchIds?: ReadonlySet<string>,
  currentRevisionId?: string,
  widenedGapAfterRevisionNumbers?: ReadonlySet<number>,
): BranchGraphLayout {
  const allBranchesById = new Map(
    branches.map((branch) => [branch.id, branch]),
  );
  const orderedBranches = orderBranches(
    branches.filter(
      (branch) =>
        !branch.deleted &&
        (visibleBranchIds === undefined || visibleBranchIds.has(branch.id)),
    ),
  );
  const laidOutBranchIds = new Set(
    orderedBranches.map((branch) => branch.id),
  );
  const revisionsById = new Map(
    revisions.map((revision) => [revision.signature, revision]),
  );
  const renderedRevisions = [...revisionsById.values()]
    .filter((revision) => laidOutBranchIds.has(revision.branchId))
    .sort(
      (left, right) =>
        left.timestamp - right.timestamp ||
        left.number - right.number ||
        left.signature.localeCompare(right.signature),
    );

  const resolvedParents = new Map<string, ResolvedParent[]>();
  for (const revision of renderedRevisions) {
    resolvedParents.set(
      revision.signature,
      resolveRenderableParents(
        revision.parents,
        revisionsById,
        allBranchesById,
      ),
    );
  }

  const renderedBranchById = new Map(
    renderedRevisions.map((revision) => [
      revision.signature,
      revision.branchId,
    ]),
  );
  const labelledBranches = orderedBranches.filter(
    (branch) =>
      branch.parentBranchId && branch.parentBranchId !== branch.id,
  );
  const anchorInfo = new Map<string, AnchorInfo>();
  for (const branch of labelledBranches) {
    const ancestor = visibleAncestor(branch, allBranchesById);
    if (!ancestor) continue;
    if (
      branch.parentRevision &&
      renderedBranchById.get(branch.parentRevision) === ancestor.id
    ) {
      anchorInfo.set(branch.id, {
        kind: "revision",
        id: branch.parentRevision,
      });
    } else {
      anchorInfo.set(branch.id, {
        kind: "label",
        id: labelNodeId(ancestor.id),
      });
    }
  }

  const labelChildren = new Map<string, string[]>();
  const revisionChildren = new Map<string, string[]>();
  for (const branch of labelledBranches) {
    const info = anchorInfo.get(branch.id);
    if (!info) continue;
    const target = info.kind === "label" ? labelChildren : revisionChildren;
    const key =
      info.kind === "label" ? info.id.slice("label:".length) : info.id;
    const children = target.get(key) ?? [];
    children.push(branch.id);
    target.set(key, children);
  }
  const cascadeDepth = new Map<string, number>();
  const deepestChain = (branchId: string): number => {
    const cached = cascadeDepth.get(branchId);
    if (cached !== undefined) return cached;
    cascadeDepth.set(branchId, 1);
    let deepest = 0;
    for (const child of labelChildren.get(branchId) ?? []) {
      deepest = Math.max(deepest, deepestChain(child));
    }
    const depth = 1 + deepest;
    cascadeDepth.set(branchId, depth);
    return depth;
  };
  const reservationByRevision = new Map<string, number>();
  for (const [revisionId, roots] of revisionChildren) {
    reservationByRevision.set(
      revisionId,
      Math.max(0, ...roots.map(deepestChain)),
    );
  }

  const currentBranchId =
    branches.find((branch) => branch.name === currentBranch)?.id ?? null;
  const currentTip =
    currentRevisionId ??
    branches.find((branch) => branch.name === currentBranch)?.latest;
  const branchColors = new Map(
    branches.map((branch) => [branch.id, stringToColor(branch.id)]),
  );
  const nodes: BranchGraphNode[] = [];
  let nextX = 0;
  for (const revision of renderedRevisions) {
    const author = normalizeAuthorIdentity(
      revision.committedBy || revision.createdBy,
    );
    nodes.push({
      ...revision,
      id: revision.signature,
      type: "revision",
      x: nextX,
      y: 0,
      lane: 0,
      isCurrent: revision.signature === currentTip,
      isBranchingPoint: false,
      isMergingPoint: false,
      color:
        branchColors.get(revision.branchId) ?? BRANCH_GRAPH_BRANCH_COLOR,
      innerColor: stringToColor(author.key),
      authorInitial: author.initial,
    });
    nextX +=
      BRANCH_GRAPH_NODE_GAP *
      (widenedGapAfterRevisionNumbers?.has(revision.number) ? 2 : 1);
    nextX +=
      (reservationByRevision.get(revision.signature) ?? 0) *
      BRANCH_GRAPH_LABEL_SLOTS;
  }

  const rootLabelNodes: BranchGraphLabelNode[] = [];
  for (const branch of orderedBranches) {
    if (branch.parentBranchId && branch.parentBranchId !== branch.id) {
      continue;
    }
    const root = nodes.find(
      (node) =>
        node.type === "revision" &&
        node.branchId === branch.id &&
        isEmptyRevision(node.parents[0]),
    );
    if (root) {
      rootLabelNodes.push({
        id: labelNodeId(branch.id),
        type: "branch-label",
        branchId: branch.id,
        name: branch.name,
        x:
          root.x -
          BRANCH_GRAPH_NODE_GAP * Math.ceil(BRANCH_GRAPH_LABEL_SLOTS / 2),
        y: 0,
        lane: 0,
      });
    }
  }
  nodes.push(...rootLabelNodes);

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  for (const branch of topologicalLabels(orderedBranches, allBranchesById)) {
    const info = anchorInfo.get(branch.id);
    const anchor = info ? nodeById.get(info.id) : undefined;
    if (!anchor) continue;
    const labelNode: BranchGraphLabelNode = {
      id: labelNodeId(branch.id),
      type: "branch-label",
      branchId: branch.id,
      name: branch.name,
      x:
        anchor.x +
        BRANCH_GRAPH_NODE_GAP *
          (anchor.type === "branch-label"
            ? BRANCH_GRAPH_LABEL_SLOTS
            : Math.ceil(BRANCH_GRAPH_LABEL_SLOTS / 2)),
      y: 0,
      lane: 0,
    };
    nodes.push(labelNode);
    nodeById.set(labelNode.id, labelNode);
  }

  const branchLanes = assignBranchLanesByExtent(
    orderedBranches,
    nodes,
    renderedRevisions,
    resolvedParents,
    allBranchesById,
  );
  for (const node of nodes) {
    node.lane = branchLanes.get(node.branchId) ?? 0;
    node.y = node.lane * BRANCH_GRAPH_LANE_HEIGHT;
  }

  const edges: BranchGraphEdge[] = [];
  for (const revision of renderedRevisions) {
    for (const parent of resolvedParents.get(revision.signature) ?? []) {
      const childNode = nodeById.get(revision.signature);
      const parentNode = nodeById.get(parent.revisionId);
      if (
        childNode?.type !== "revision" ||
        parentNode?.type !== "revision"
      ) {
        continue;
      }
      if (
        parentNode.branchId !== childNode.branchId &&
        parent.viaSpineOnly
      ) {
        continue;
      }
      const isMergeEdge =
        !parent.viaSpineOnly &&
        parentNode.branchId !== childNode.branchId;
      const shape: BranchGraphEdgeShape =
        isMergeEdge && childNode.lane > parentNode.lane
          ? "s-shape"
          : "l-shape";
      edges.push({
        id: `${childNode.id}-${parentNode.id}`,
        fromId: childNode.id,
        toId: parentNode.id,
        ownerBranchId: isMergeEdge
          ? parentNode.branchId
          : childNode.branchId,
        shape,
        path: revisionEdgePath(childNode, parentNode, shape),
        color:
          branchColors.get(
            isMergeEdge ? parentNode.branchId : childNode.branchId,
          ) ?? BRANCH_GRAPH_BRANCH_COLOR,
        isMergeEdge,
      });
    }
  }

  for (const node of nodes) {
    if (node.type !== "branch-label") continue;
    const branch = allBranchesById.get(node.branchId);
    if (!branch) continue;
    const firstRevision = nodes.find(
      (candidate) =>
        candidate.type === "revision" &&
        candidate.branchId === node.branchId,
    );
    if (firstRevision) {
      edges.push({
        id: `${firstRevision.id}-${node.id}`,
        fromId: firstRevision.id,
        toId: node.id,
        ownerBranchId: node.branchId,
        shape: "l-shape",
        path: labelEdgePath(firstRevision, node),
        color:
          branchColors.get(node.branchId) ?? BRANCH_GRAPH_BRANCH_COLOR,
        isMergeEdge: false,
      });
    }
    if (!branch.parentBranchId || branch.parentBranchId === branch.id) {
      continue;
    }
    const anchorId = resolveButtonAnchor(branch, nodeById, allBranchesById);
    const anchor = anchorId ? nodeById.get(anchorId) : undefined;
    if (!anchor) continue;
    edges.push({
      id: `${node.id}-${anchor.id}`,
      fromId: node.id,
      toId: anchor.id,
      ownerBranchId: node.branchId,
      shape: "l-shape",
      path: labelEdgePath(node, anchor),
      color:
        branchColors.get(node.branchId) ?? BRANCH_GRAPH_BRANCH_COLOR,
      isMergeEdge: false,
    });
  }

  const parentCountByRevision = new Map<string, number>();
  for (const revision of renderedRevisions) {
    const count = (resolvedParents.get(revision.signature) ?? []).filter(
      (parent) => {
        const parentRevision = revisionsById.get(parent.revisionId);
        if (!parentRevision) return false;
        return !(
          parentRevision.branchId !== revision.branchId &&
          parent.viaSpineOnly
        );
      },
    ).length;
    parentCountByRevision.set(revision.signature, count);
  }
  const branchPointRevisions = new Set(
    branches.flatMap((branch) =>
      !branch.deleted && branch.parentRevision && !isPersonal(branch)
        ? [branch.parentRevision]
        : [],
    ),
  );
  for (const node of nodes) {
    if (node.type !== "revision") continue;
    node.isBranchingPoint = branchPointRevisions.has(node.signature);
    node.isMergingPoint =
      (parentCountByRevision.get(node.id) ?? 0) > 1 ||
      (node.isBranchingPoint &&
        node.parents.filter((parent) => !isEmptyRevision(parent)).length > 1);
  }

  const archiveGroups = new Map<
    string,
    { anchor: BranchGraphNode; branchIds: string[] }
  >();
  for (const branch of branches.filter((candidate) => candidate.deleted)) {
    const ancestor = visibleAncestor(branch, allBranchesById);
    if (!ancestor) continue;
    const revisionAnchor =
      branch.parentRevision &&
      nodeById.get(branch.parentRevision)?.type === "revision" &&
      nodeById.get(branch.parentRevision)?.branchId === ancestor.id
        ? nodeById.get(branch.parentRevision)
        : undefined;
    const anchor =
      revisionAnchor ?? nodeById.get(labelNodeId(ancestor.id));
    if (!anchor) continue;
    const group = archiveGroups.get(anchor.id) ?? {
      anchor,
      branchIds: [],
    };
    group.branchIds.push(branch.id);
    archiveGroups.set(anchor.id, group);
  }
  const archiveIcons = [...archiveGroups.values()].map((group) => ({
    anchorNodeId: group.anchor.id,
    branchIds: group.branchIds.sort((left, right) => {
      const leftBranch = allBranchesById.get(left);
      const rightBranch = allBranchesById.get(right);
      return (
        Number(leftBranch?.created ?? 0) - Number(rightBranch?.created ?? 0) ||
        (leftBranch?.name ?? left).localeCompare(rightBranch?.name ?? right)
      );
    }),
    x: group.anchor.x,
    y: group.anchor.y + 27,
  }));

  const staticLabels = nodes
    .filter(
      (node): node is BranchGraphLabelNode =>
        node.type === "branch-label",
    )
    .flatMap(
    (node): BranchGraphLabel[] => {
      const branch = allBranchesById.get(node.branchId);
      if (!branch) return [];
      return [
        {
          branchId: node.branchId,
          name: node.name,
          x: node.x,
          y: node.y,
          maxWidth: BRANCH_GRAPH_LABEL_MAX_WIDTH,
          isCurrent: branch.id === currentBranchId,
          color:
            branchColors.get(node.branchId) ?? BRANCH_GRAPH_BRANCH_COLOR,
        },
      ];
    },
  );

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
    if (node.type !== "revision") continue;
    const date = new Date(node.timestamp);
    if (!Number.isFinite(date.getTime())) continue;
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

  const xs = nodes.map((node) => node.x);
  const ys = nodes.map((node) => node.y);
  const padding = 54;
  return {
    nodes,
    nodeById,
    edges,
    staticLabels,
    archiveIcons,
    dates: [...datesByDay.values()]
      .sort((left, right) => left.minX - right.minX)
      .map((date) => ({
        ...date,
        label: dateFormatter.format(new Date(date.dateMs)),
      })),
    branchLanes,
    branchLaneY: new Map(
      [...branchLanes].map(([branchId, lane]) => [
        branchId,
        lane * BRANCH_GRAPH_LANE_HEIGHT,
      ]),
    ),
    minX: (xs.length ? Math.min(...xs) : 0) - padding,
    maxX: (xs.length ? Math.max(...xs) : 0) + padding,
    minY: (ys.length ? Math.min(...ys) : 0) - padding,
    maxY: (ys.length ? Math.max(...ys) : 0) + padding,
  };
}
