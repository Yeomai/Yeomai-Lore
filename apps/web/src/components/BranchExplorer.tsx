// SPDX-FileCopyrightText: 2026 Epic Games, Inc.
// SPDX-License-Identifier: MIT

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { BranchSummary } from "@lore-portal/shared";
import {
  buildBranchTree,
  type BranchTreeNode,
} from "../lib/branch-tree";

interface BranchExplorerLabels {
  title: string;
  defaultBranch: string;
  currentBranch: string;
  expand: string;
  collapse: string;
  archive: string;
  archived: string;
  restore: string;
  switch: string;
}

const currentAncestorKeys = (
  tree: BranchTreeNode[],
  currentBranch: string,
): Record<string, true> => {
  const revealed: Record<string, true> = Object.create(null);
  const visit = (nodes: BranchTreeNode[]): boolean => {
    for (const node of nodes) {
      if (node.branch.name === currentBranch) return true;
      if (visit(node.children)) {
        revealed[node.branch.id] = true;
        return true;
      }
    }
    return false;
  };
  visit(tree);
  return revealed;
};

const isExpanded = (
  expanded: Record<string, boolean>,
  revealed: Record<string, true>,
  branchId: string,
  depth: number,
) => expanded[branchId] ?? (depth === 0 || branchId in revealed);

export function BranchExplorer({
  canWrite,
  branches,
  archivedBranches,
  currentBranch,
  selectedBranchId,
  defaultBranchId,
  busyBranchId,
  labels,
  onSelect,
  onOpen,
  onArchive,
  onRestore,
}: {
  canWrite: boolean;
  branches: BranchSummary[];
  archivedBranches: BranchSummary[];
  currentBranch: string;
  selectedBranchId: string | null;
  defaultBranchId: string;
  busyBranchId: string | null;
  labels: BranchExplorerLabels;
  onSelect: (branch: BranchSummary) => void;
  onOpen: (branch: BranchSummary) => void;
  onArchive: (branch: BranchSummary) => void | Promise<void>;
  onRestore: (branch: BranchSummary) => void | Promise<void>;
}) {
  const tree = useMemo(
    () => buildBranchTree(branches, defaultBranchId),
    [branches, defaultBranchId],
  );
  const revealed = useMemo(
    () => currentAncestorKeys(tree, currentBranch),
    [currentBranch, tree],
  );
  const [expanded, setExpanded] = useState<Record<string, boolean>>(
    Object.create(null),
  );
  const [menu, setMenu] = useState<{
    branch: BranchSummary;
    x: number;
    y: number;
  } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => {
      if (!(event.target as Element).closest(".branch-explorer-menu")) {
        setMenu(null);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  useEffect(() => {
    if (!selectedBranchId) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-branch-id="${selectedBranchId}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedBranchId]);

  return (
    <aside className="branch-explorer" aria-label={labels.title}>
      <header className="branch-explorer-heading">
        <strong>{labels.title}</strong>
        <span>{branches.length}</span>
      </header>
      <ul className="branch-explorer-tree" ref={listRef} role="tree">
        {tree.map((node) => (
          <BranchExplorerItem
            key={node.branch.id}
            node={node}
            depth={0}
            currentBranch={currentBranch}
            selectedBranchId={selectedBranchId}
            defaultBranchId={defaultBranchId}
            busyBranchId={busyBranchId}
            expanded={expanded}
            revealed={revealed}
            labels={labels}
            onSelect={onSelect}
            onOpen={onOpen}
            onContextMenu={(branch, position) =>
              setMenu({ branch, ...position })
            }
            onToggle={(branchId, toggleDepth) =>
              setExpanded((current) => ({
                ...current,
                [branchId]: !isExpanded(current, revealed, branchId, toggleDepth),
              }))
            }
          />
        ))}
      </ul>
      {archivedBranches.length ? (
        <section className="branch-explorer-archived">
          <h3>{labels.archived}</h3>
          <ul>
            {archivedBranches.map((branch) => (
              <li key={branch.id}>
                <span title={branch.name}>{branch.name}</span>
                <button
                  type="button"
                  disabled={!canWrite || busyBranchId !== null}
                  onClick={() => void onRestore(branch)}
                >
                  {labels.restore}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {menu ? (
        <div
          className="branch-explorer-menu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
        >
          <button
            type="button"
            role="menuitem"
            disabled={menu.branch.name === currentBranch}
            onClick={() => {
              setMenu(null);
              onOpen(menu.branch);
            }}
          >
            {labels.switch}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={
              !canWrite ||
              menu.branch.name === currentBranch ||
              menu.branch.id === defaultBranchId ||
              menu.branch.category === "personal" ||
              busyBranchId !== null
            }
            onClick={() => {
              const branch = menu.branch;
              setMenu(null);
              void onArchive(branch);
            }}
          >
            {labels.archive}
          </button>
        </div>
      ) : null}
    </aside>
  );
}

function BranchExplorerItem({
  node,
  depth,
  currentBranch,
  selectedBranchId,
  defaultBranchId,
  busyBranchId,
  expanded,
  revealed,
  labels,
  onSelect,
  onOpen,
  onContextMenu,
  onToggle,
}: {
  node: BranchTreeNode;
  depth: number;
  currentBranch: string;
  selectedBranchId: string | null;
  defaultBranchId: string;
  busyBranchId: string | null;
  expanded: Record<string, boolean>;
  revealed: Record<string, true>;
  labels: BranchExplorerLabels;
  onSelect: (branch: BranchSummary) => void;
  onOpen: (branch: BranchSummary) => void;
  onContextMenu: (
    branch: BranchSummary,
    position: { x: number; y: number },
  ) => void;
  onToggle: (branchId: string, depth: number) => void;
}) {
  const branch = node.branch;
  const hasChildren = node.children.length > 0;
  const open = isExpanded(expanded, revealed, branch.id, depth);
  const isSelected = branch.id === selectedBranchId;
  const isCurrent = branch.name === currentBranch;
  const isDefault = branch.id === defaultBranchId;

  return (
    <li role="treeitem" aria-expanded={hasChildren ? open : undefined}>
      <div
        className={`branch-explorer-row ${isSelected ? "is-selected" : ""} ${
          isCurrent ? "is-current" : ""
        }`}
        data-branch-id={branch.id}
        aria-busy={busyBranchId === branch.id || undefined}
        style={{ paddingLeft: `${8 + depth * 16}px` }}
        role="button"
        tabIndex={0}
        title={branch.name}
        onClick={() => onSelect(branch)}
        onDoubleClick={() => onOpen(branch)}
        onContextMenu={(event) => {
          event.preventDefault();
          onContextMenu(branch, { x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") onSelect(branch);
          if (event.key === " ") {
            event.preventDefault();
            if (hasChildren) onToggle(branch.id, depth);
          }
        }}
      >
        <button
          type="button"
          className="branch-explorer-twisty"
          aria-label={
            hasChildren
              ? open
                ? labels.collapse
                : labels.expand
              : undefined
          }
          disabled={!hasChildren}
          onClick={(event) => {
            event.stopPropagation();
            onToggle(branch.id, depth);
          }}
        >
          {hasChildren ? (open ? "⌄" : "›") : null}
        </button>
        <span className="branch-explorer-name">{branch.name}</span>
        {isDefault ? (
          <span className="branch-explorer-badge">{labels.defaultBranch}</span>
        ) : null}
        {isCurrent ? (
          <span className="branch-explorer-current" title={labels.currentBranch}>
            ✓
          </span>
        ) : null}
        {busyBranchId === branch.id ? (
          <span className="branch-explorer-busy">…</span>
        ) : null}
      </div>
      {hasChildren && open ? (
        <ul className="branch-explorer-children" role="group">
          {node.children.map((child) => (
            <BranchExplorerItem
              key={child.branch.id}
              node={child}
              depth={depth + 1}
              currentBranch={currentBranch}
              selectedBranchId={selectedBranchId}
              defaultBranchId={defaultBranchId}
              busyBranchId={busyBranchId}
              expanded={expanded}
              revealed={revealed}
              labels={labels}
              onSelect={onSelect}
              onOpen={onOpen}
              onContextMenu={onContextMenu}
              onToggle={onToggle}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}
