// SPDX-FileCopyrightText: 2026 Epic Games, Inc.
// SPDX-License-Identifier: MIT
// Adapted from the Lore Desktop branch-explorer tree builder.

import type { BranchSummary } from "@lore-portal/shared";

export type BranchRow = BranchSummary & {
  depth: number;
  hasChildren: boolean;
};

export interface BranchTreeNode {
  branch: BranchSummary;
  children: BranchTreeNode[];
}

export function buildBranchTree(
  branches: BranchSummary[],
  defaultBranchId: string,
): BranchTreeNode[] {
  const ids = new Set(branches.map((branch) => branch.id));
  const children = new Map<string | null, BranchSummary[]>();
  for (const branch of branches) {
    const parentId =
      branch.ancestors?.find((id) => id !== branch.id && ids.has(id)) ??
      (branch.parentBranchId && ids.has(branch.parentBranchId)
        ? branch.parentBranchId
        : null);
    const siblings = children.get(parentId) ?? [];
    siblings.push(branch);
    children.set(parentId, siblings);
  }
  for (const siblings of children.values()) {
    siblings.sort((left, right) => left.name.localeCompare(right.name));
  }

  const roots = children.get(null) ?? [];
  const visited = new Set<string>();
  const visit = (branch: BranchSummary): BranchTreeNode | null => {
    if (visited.has(branch.id)) return null;
    visited.add(branch.id);
    return {
      branch,
      children: (children.get(branch.id) ?? [])
        .map(visit)
        .filter((node): node is BranchTreeNode => node !== null),
    };
  };
  const tree = roots
    .map(visit)
    .filter((node): node is BranchTreeNode => node !== null);
  for (const branch of branches) {
    const node = visit(branch);
    if (node) tree.push(node);
  }
  return tree;
}

export function buildBranchRows(
  branches: BranchSummary[],
  defaultBranchId: string,
): BranchRow[] {
  const result: BranchRow[] = [];
  const visit = (node: BranchTreeNode, depth: number) => {
    result.push({
      ...node.branch,
      depth,
      hasChildren: node.children.length > 0,
    });
    for (const child of node.children) visit(child, depth + 1);
  };
  for (const node of buildBranchTree(branches, defaultBranchId)) visit(node, 0);
  return result;
}
