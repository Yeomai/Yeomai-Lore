import type { BranchSummary, RevisionSummary } from "@lore-portal/shared";
import { describe, expect, it } from "vitest";
import {
  BRANCH_GRAPH_LANE_HEIGHT,
  BRANCH_GRAPH_NODE_GAP,
  buildBranchGraph,
} from "./branch-graph";

function revision(
  signature: string,
  timestamp: number,
  parents: string[] = [],
  branchId = "main",
): RevisionSummary {
  return {
    signature,
    branchId,
    number: timestamp,
    parents,
    message: signature,
    createdBy: "admin",
    committedBy: "admin",
    timestamp,
  };
}

function branch(
  id: string,
  name: string,
  latest: string,
  parentRevision: string | null = null,
  parentBranchId: string | null = null,
): BranchSummary {
  return {
    id,
    name,
    creator: "admin",
    latest,
    deleted: false,
    parentBranchId,
    parentRevision,
  };
}

describe("branch graph", () => {
  it("lays revisions out horizontally and branches on separate lanes", () => {
    const layout = buildBranchGraph(
      [
        revision("merge", 5, ["develop", "feature"]),
        revision("develop", 4, ["base"]),
        revision("feature", 3, ["base"], "feature"),
        revision("base", 2),
      ],
      [
        branch("main", "main", "merge"),
        branch("feature", "feature", "feature", "base", "main"),
      ],
      "en",
      "main",
    );

    const positions = Object.fromEntries(
      layout.nodes.map((node) => [node.signature, node]),
    );
    expect(positions.base!.x).toBeLessThan(positions.feature!.x);
    expect(positions.feature!.x).toBeLessThan(positions.develop!.x);
    expect(positions.develop!.x).toBeLessThan(positions.merge!.x);
    expect(positions.feature!.y).toBe(BRANCH_GRAPH_LANE_HEIGHT);
    expect(positions.base!.y).toBe(0);
    expect(layout.edges).toHaveLength(3);
    expect(layout.labels).toMatchObject([
      { name: "main", isCurrent: true },
      { name: "feature", isCurrent: false, originPath: expect.any(String) },
    ]);
    expect(layout.nodes.find((node) => node.signature === "merge")).toMatchObject(
      { isCurrent: true, isMergingPoint: true },
    );
    expect(layout.nodes.find((node) => node.signature === "base")).toMatchObject(
      { isBranchingPoint: true },
    );
  });

  it("aligns sibling labels and advances sibling nodes by one normal gap", () => {
    const layout = buildBranchGraph(
      [
        revision("right", 4, ["base"], "right"),
        revision("left", 3, ["base"], "left"),
        revision("base", 2),
      ],
      [
        branch("main", "main", "base"),
        branch("left", "graph-test-left", "left", "base", "main"),
        branch("right", "graph-test-right", "right", "base", "main"),
      ],
      "en",
      "main",
    );

    const leftLabel = layout.labels.find((label) => label.branchId === "left")!;
    const rightLabel = layout.labels.find(
      (label) => label.branchId === "right",
    )!;
    const leftNode = layout.nodes.find((node) => node.signature === "left")!;
    const rightNode = layout.nodes.find((node) => node.signature === "right")!;
    expect(leftLabel.x - leftLabel.width).toBe(rightLabel.x - rightLabel.width);
    expect(rightNode.x - leftNode.x).toBe(BRANCH_GRAPH_NODE_GAP);
    expect(leftLabel.connectorLength).toBe(leftNode.x - leftLabel.x);
    expect(rightLabel.connectorLength).toBe(rightNode.x - rightLabel.x);
  });
});
