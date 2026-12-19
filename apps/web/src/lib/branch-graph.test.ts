import type { BranchSummary, RevisionSummary } from "@lore-portal/shared";
import { describe, expect, it } from "vitest";
import {
  BRANCH_GRAPH_LANE_HEIGHT,
  buildBranchGraph,
  computeBranchGraphLabels,
  normalizeAuthorIdentity,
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
  ancestors: string[] = [],
): BranchSummary {
  return {
    id,
    name,
    creator: "admin",
    latest,
    deleted: false,
    parentBranchId,
    parentRevision,
    ancestors,
  };
}

describe("branch graph", () => {
  it("normalizes imported author spelling variants to one identity", () => {
    expect(
      normalizeAuthorIdentity("ARNO <arnochen101@gmail.com>"),
    ).toEqual({
      key: "arnochen101@gmail.com",
      initial: "A",
    });
    expect(
      normalizeAuthorIdentity("Arno Chen <arnochen101@gmail.com>").key,
    ).toBe("arnochen101@gmail.com");
  });

  it("lays revisions out oldest-to-newest and assigns one lane per branch", () => {
    const layout = buildBranchGraph(
      [
        revision("merge", 5, ["develop", "feature"]),
        revision("develop", 4, ["base"]),
        revision("feature", 3, ["base"], "feature"),
        revision("base", 2),
      ],
      [
        branch("main", "main", "merge"),
        branch("feature", "feature", "feature", "base", "main", ["main"]),
      ],
      "en",
      "main",
    );

    const positions = Object.fromEntries(
      layout.nodes
        .filter((node) => node.type === "revision")
        .map((node) => [node.signature, node]),
    );
    expect(positions.base!.id).toBe("base");
    expect(positions.base!.x).toBeLessThan(positions.feature!.x);
    expect(positions.feature!.x).toBeLessThan(positions.develop!.x);
    expect(positions.develop!.x).toBeLessThan(positions.merge!.x);
    expect(positions.feature!.y).toBe(BRANCH_GRAPH_LANE_HEIGHT);
    expect(positions.base!.y).toBe(0);
    expect(positions.merge).toMatchObject({
      isCurrent: true,
      isMergingPoint: true,
    });
    expect(positions.base).toMatchObject({ isBranchingPoint: true });
  });

  it("renders only the initially loaded branch history", () => {
    const layout = buildBranchGraph(
      [
        revision("base", 1),
        revision("tip", 2, ["base"]),
        revision("other", 3, ["base"], "other"),
      ],
      [branch("main", "main", "tip")],
      "en",
      "main",
    );

    expect([...layout.branchLanes]).toEqual([["main", 0]]);
    expect(layout.staticLabels.map((label) => label.name)).toEqual(["main"]);
    expect(
      layout.nodes.filter((node) => node.type === "revision").length,
    ).toBe(2);
  });

  it("keeps a widened gap for branch labels after configured revisions", () => {
    const mainBranch = branch("main", "main", "fourteen");
    const layout = buildBranchGraph(
      [revision("thirteen", 13), revision("fourteen", 14, ["thirteen"])],
      [mainBranch],
      "en",
      "main",
      undefined,
      undefined,
      new Set([13]),
    );

    expect(layout.nodeById.get("fourteen")?.x).toBe(80);
    expect(
      computeBranchGraphLabels(layout, [mainBranch], "main", 60),
    ).toMatchObject([{ branchId: "main", x: 40 }]);
  });

  it("marks a mixed fork/merge node using hidden branch metadata", () => {
    const layout = buildBranchGraph(
      [
        revision("base", 1),
        revision("other-base", 2),
        revision("tip", 3, ["base", "other-base"]),
      ],
      [
        branch("main", "main", "tip"),
        branch("side", "side", "side", "base", "main", ["main"]),
        branch("child", "child", "tip", "tip", "main", ["main"]),
      ],
      "en",
      "main",
      new Set(["main"]),
    );

    expect(layout.nodeById.get("tip")).toMatchObject({
      isBranchingPoint: true,
      isMergingPoint: true,
    });
  });

  it("draws every branch label and its fork connector", () => {
    const layout = buildBranchGraph(
      [
        revision("base", 1),
        revision("feature", 2, ["base"], "feature"),
      ],
      [
        branch("main", "main", "base"),
        branch("feature", "feature", "feature", "base", "main", ["main"]),
      ],
      "en",
      "main",
    );

    expect(layout.staticLabels.map((label) => label.name).sort()).toEqual([
      "feature",
      "main",
    ]);
    expect(
      layout.edges.some(
        (edge) =>
          edge.fromId === "label:feature" && edge.toId === "base",
      ),
    ).toBe(true);
    expect(
      layout.edges.find((edge) => edge.fromId === "feature")?.path,
    ).toContain(" L ");
  });

  it("anchors an empty branch past an archived parent to the nearest live branch", () => {
    const layout = buildBranchGraph(
      [
        revision("base", 1),
        revision("archived-tip", 2, ["base"], "archived"),
      ],
      [
        branch("main", "main", "base"),
        branch(
          "child",
          "child",
          "archived-tip",
          "archived-tip",
          "archived",
          ["archived", "main"],
        ),
      ],
      "en",
      "main",
    );

    expect(layout.nodeById.has("label:child")).toBe(true);
    expect(
      layout.edges.some(
        (edge) =>
          edge.fromId === "label:child" &&
          edge.toId === "label:main",
      ),
    ).toBe(true);
  });

  it("uses the official S route for a merge arriving from a deeper lane", () => {
    const layout = buildBranchGraph(
      [
        revision("base", 1),
        revision("side", 2, ["base"], "feature"),
        revision("main-tip", 3, ["base"]),
        revision("merge", 4, ["side", "main-tip"], "feature"),
      ],
      [
        branch("main", "main", "main-tip"),
        branch(
          "feature",
          "feature",
          "merge",
          "base",
          "main",
          ["main"],
        ),
      ],
      "en",
      "feature",
    );

    const crossLaneEdge = layout.edges.find(
      (edge) => edge.fromId === "merge" && edge.toId === "main-tip",
    );
    expect(crossLaneEdge).toMatchObject({ shape: "s-shape" });
    expect(crossLaneEdge?.path).toContain(" A ");
    expect(crossLaneEdge?.path).not.toContain(" C ");
  });

  it("does not mark a merge when the parent revision is absent", () => {
    const layout = buildBranchGraph(
      [revision("merge", 3, ["base", "missing"]), revision("base", 2)],
      [branch("main", "main", "merge")],
      "en",
      "main",
    );

    expect(
      layout.nodes.find(
        (node) => node.type === "revision" && node.id === "merge",
      ),
    ).toMatchObject({ isMergingPoint: false });
  });

  it("groups deleted branches into an archive icon on the nearest live anchor", () => {
    const archived = branch("archived", "archived", "base", "base", "main", [
      "main",
    ]);
    archived.deleted = true;
    const layout = buildBranchGraph(
      [revision("base", 1)],
      [branch("main", "main", "base"), archived],
      "en",
      "main",
    );

    expect(layout.archiveIcons).toMatchObject([
      {
        anchorNodeId: "base",
        branchIds: ["archived"],
      },
    ]);
  });
});
