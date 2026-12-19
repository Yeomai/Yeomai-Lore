// SPDX-FileCopyrightText: 2026 Epic Games, Inc.
// SPDX-License-Identifier: MIT

"use client";

import type { BranchSummary, RevisionSummary } from "@lore-portal/shared";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  BRANCH_GRAPH_CAPSULE_HEIGHT,
  BRANCH_GRAPH_CAPSULE_WIDTH,
  buildBranchGraph,
  computeBranchGraphLabels,
  type BranchGraphLabel,
  type BranchGraphRevisionNode,
  type BranchGraphLayout,
} from "../lib/branch-graph";
import { clientApi } from "../lib/client-api";
import { BranchExplorer } from "./BranchExplorer";

interface BranchGraphResponse {
  revisions: RevisionSummary[];
}

interface BranchGraphLabels {
  title: string;
  trigger: string;
  close: string;
  loading: string;
  empty: string;
  failed: string;
  zoomIn: string;
  zoomOut: string;
  fit: string;
  explorerTitle: string;
  reload: string;
  newBranch: string;
  parentBranch: string;
  branchName: string;
  create: string;
  cancel: string;
  archive: string;
  archived: string;
  restore: string;
  switch: string;
  defaultBranch: string;
  currentBranch: string;
  expandBranch: string;
  collapseBranch: string;
}

interface BranchGraphProps {
  canWrite: boolean;
  basePath: string;
  viewMode: string;
  branches: BranchSummary[];
  currentBranch: string;
  currentRevisionId?: string | undefined;
  widenedGapAfterRevisionNumbers?: readonly number[] | undefined;
  defaultBranchId: string;
  locale: string;
  labels: BranchGraphLabels;
}

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

const DATE_AXIS_HEIGHT = 32;
const MAX_GRAPH_ZOOM = 20;

export function BranchGraph({
  canWrite,
  basePath,
  viewMode,
  branches,
  currentBranch,
  currentRevisionId,
  widenedGapAfterRevisionNumbers,
  defaultBranchId,
  locale,
  labels,
}: BranchGraphProps) {
  const [branchList, setBranchList] = useState(branches);
  const [graphCurrentBranch, setGraphCurrentBranch] = useState(currentBranch);
  const visibleBranches = useMemo(
    () => branchList.filter((branch) => !branch.deleted),
    [branchList],
  );
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [revisions, setRevisions] = useState<RevisionSummary[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [createBranchOpen, setCreateBranchOpen] = useState(false);
  const [busyBranchId, setBusyBranchId] = useState<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const [loadedGraphBranchIds, setLoadedGraphBranchIds] = useState<
    Set<string>
  >(new Set());
  const resizeRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
  } | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(
    () =>
      visibleBranches.find((branch) => branch.name === currentBranch)?.id ??
      null,
  );
  const [graphSelectedBranchId, setGraphSelectedBranchId] = useState<
    string | null
  >(null);
  const [focusRequest, setFocusRequest] = useState<{
    branchId: string;
    seq: number;
  } | null>(null);
  const [pulseBranchId, setPulseBranchId] = useState<string | null>(null);
  const loadedBranchIds = useRef(new Set<string>());
  const loadingBranchIds = useRef(new Set<string>());

  useEffect(() => {
    setBranchList(branches);
  }, [branches]);

  useEffect(() => {
    setGraphCurrentBranch(currentBranch);
    setGraphSelectedBranchId(null);
  }, [currentBranch]);

  useEffect(() => {
    if (!pulseBranchId) return;
    const timeout = window.setTimeout(() => setPulseBranchId(null), 1400);
    return () => window.clearTimeout(timeout);
  }, [pulseBranchId]);

  const loadBranch = useCallback(
    async (branch: BranchSummary) => {
      if (branch.deleted) return;
      if (
        loadedBranchIds.current.has(branch.id) ||
        loadingBranchIds.current.has(branch.id)
      ) {
        return;
      }
      loadingBranchIds.current.add(branch.id);
      try {
        // Each branch copy is a complete walk, matching the official visualizer.
        const history = await clientApi<BranchGraphResponse>(
          `${basePath}/revision-graph?${new URLSearchParams({
            branch: branch.id,
            timestamps: "lore",
          })}`,
        );
        loadedBranchIds.current.add(branch.id);
        setLoadedGraphBranchIds((current) => {
          const next = new Set(current);
          next.add(branch.id);
          return next;
        });
        setRevisions((current) => [
          ...new Map(
            [...(current ?? []), ...history.revisions].map((revision) => [
              revision.signature,
              revision,
            ]),
          ).values(),
        ]);
      } finally {
        loadingBranchIds.current.delete(branch.id);
      }
    },
    [basePath],
  );

  const loadBranchContext = useCallback(
    async (branch: BranchSummary) => {
      const ancestorIds = new Set(branch.ancestors ?? []);
      if (branch.parentBranchId) ancestorIds.add(branch.parentBranchId);
      const liveAncestors = visibleBranches.filter(
        (candidate) =>
          candidate.id !== branch.id && ancestorIds.has(candidate.id),
      );
      for (const ancestor of liveAncestors) {
        await loadBranch(ancestor);
      }
      await loadBranch(branch);
    },
    [loadBranch, visibleBranches],
  );

  const load = useCallback(async () => {
    if (revisions || loading) return;
    const branch =
      visibleBranches.find(
        (candidate) => candidate.name === graphCurrentBranch,
      ) ??
      visibleBranches[0];
    if (!branch) return;
    setLoading(true);
    setError(false);
    try {
      await loadBranchContext(branch);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [
    graphCurrentBranch,
    loadBranchContext,
    loading,
    revisions,
    visibleBranches,
  ]);

  const open = useCallback(() => {
    dialogRef.current?.showModal();
    void load();
  }, [load]);

  const selectBranch = useCallback(
    (branch: BranchSummary) => {
      setSelectedBranchId(branch.id);
      setGraphSelectedBranchId(branch.id);
      setPulseBranchId(branch.id);
      setFocusRequest((current) => ({
        branchId: branch.id,
        seq: (current?.seq ?? 0) + 1,
      }));
      void loadBranchContext(branch).catch(() => {
        setError(true);
      });
    },
    [loadBranchContext],
  );

  const selectBranchLabel = useCallback(
    (branch: BranchSummary) => {
      setSelectedBranchId(branch.id);
      setGraphSelectedBranchId(branch.id);
      setPulseBranchId(null);
      setFocusRequest((current) => ({
        branchId: branch.id,
        seq: (current?.seq ?? 0) + 1,
      }));
      void loadBranchContext(branch).catch(() => {
        setError(true);
      });
    },
    [loadBranchContext],
  );

  const switchBranch = useCallback(
    (branch: BranchSummary) => {
      setGraphCurrentBranch(branch.name);
      setSelectedBranchId(branch.id);
      setGraphSelectedBranchId(branch.id);
      setPulseBranchId(branch.id);
      setFocusRequest((current) => ({
        branchId: branch.id,
        seq: (current?.seq ?? 0) + 1,
      }));
      void loadBranchContext(branch).catch(() => setError(true));
    },
    [loadBranchContext],
  );

  const reloadBranches = useCallback(async () => {
    if (reloading) return;
    setReloading(true);
    setError(false);
    try {
      const response = await clientApi<{ branches: BranchSummary[] }>(
        `${basePath}/branches`,
      );
      setBranchList(response.branches);
      loadedBranchIds.current.clear();
      setLoadedGraphBranchIds(new Set());
      setRevisions(null);
      const live = response.branches.filter((branch) => !branch.deleted);
      const current =
        live.find((branch) => branch.name === graphCurrentBranch) ??
        live.find((branch) => branch.id === defaultBranchId) ??
        live[0];
      if (!current) return;
      setSelectedBranchId(current.id);
      setLoading(true);
      await loadBranchContext(current);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
      setReloading(false);
    }
  }, [
    basePath,
    graphCurrentBranch,
    defaultBranchId,
    loadBranchContext,
    reloading,
  ]);

  const archiveBranch = useCallback(
    async (branch: BranchSummary) => {
      if (
        branch.deleted ||
        branch.id === defaultBranchId ||
        branch.name === graphCurrentBranch ||
        busyBranchId
      ) {
        return;
      }
      if (!window.confirm(`${labels.archive} “${branch.name}”?`)) return;
      setBusyBranchId(branch.id);
      try {
        await clientApi(`${basePath}/branches/${branch.id}`, {
          method: "DELETE",
        });
        await reloadBranches();
      } catch (cause) {
        setError(true);
        window.alert(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusyBranchId(null);
      }
    },
    [
      basePath,
      busyBranchId,
      graphCurrentBranch,
      defaultBranchId,
      labels.archive,
      reloadBranches,
    ],
  );

  const restoreBranch = useCallback(
    async (branch: BranchSummary) => {
      if (!branch.deleted || busyBranchId) return;
      setBusyBranchId(branch.id);
      try {
        await clientApi(
          `${basePath}/branches/${branch.id}/restore`,
          { method: "POST" },
        );
        await reloadBranches();
      } catch (cause) {
        setError(true);
        window.alert(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusyBranchId(null);
      }
    },
    [basePath, busyBranchId, reloadBranches],
  );

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: sidebarWidth,
    };
  };

  const resizeSidebar = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setSidebarWidth(
      Math.round(
        Math.min(
          Math.max(180, drag.startWidth + event.clientX - drag.startX),
          Math.min(420, window.innerWidth * 0.4),
        ),
      ),
    );
  };

  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (resizeRef.current?.pointerId === event.pointerId) {
      resizeRef.current = null;
    }
  };

  const selectedBranch =
    visibleBranches.find((branch) => branch.id === selectedBranchId)?.name ??
    graphCurrentBranch;

  return (
    <>
      <button
        type="button"
        className="repo-ref-count repo-ref-count-link branch-graph-trigger"
        onClick={open}
        aria-haspopup="dialog"
      >
        <BranchIcon />
        <strong>{visibleBranches.length}</strong>
        <span>{labels.trigger}</span>
      </button>
      <dialog
        ref={dialogRef}
        className="branch-graph-dialog"
        aria-label={labels.title}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            dialogRef.current?.close();
          }
        }}
      >
        <div className="branch-graph-dialog-content">
          <header className="branch-graph-dialog-heading">
            <div>
              <span className="eyebrow">{labels.title}</span>
              <h2>{selectedBranch}</h2>
            </div>
            <div className="branch-graph-toolbar-actions">
              <button
                type="button"
                onClick={() => void reloadBranches()}
                disabled={reloading}
              >
                {labels.reload}
              </button>
              <button
                type="button"
                disabled={!canWrite}
                onClick={() => setCreateBranchOpen(true)}
              >
                + {labels.newBranch}
              </button>
              <button
                type="button"
                className="dialog-close"
                onClick={() => dialogRef.current?.close()}
                aria-label={labels.close}
              >
                ×
              </button>
            </div>
          </header>
          <div
            className="branch-graph-workbench"
            style={{
              gridTemplateColumns: `${sidebarWidth}px 2px minmax(0, 1fr)`,
            }}
          >
            <BranchExplorer
              canWrite={canWrite}
              branches={visibleBranches}
              currentBranch={graphCurrentBranch}
              selectedBranchId={selectedBranchId}
              defaultBranchId={defaultBranchId}
              busyBranchId={busyBranchId}
              archivedBranches={branchList.filter(
                (branch) => branch.deleted,
              )}
              labels={{
                title: labels.explorerTitle,
                defaultBranch: labels.defaultBranch,
                currentBranch: labels.currentBranch,
                expand: labels.expandBranch,
                collapse: labels.collapseBranch,
                archive: labels.archive,
                archived: labels.archived,
                restore: labels.restore,
                switch: labels.switch,
              }}
              onSelect={selectBranch}
              onOpen={switchBranch}
              onArchive={archiveBranch}
              onRestore={restoreBranch}
            />
            <div
              className="branch-explorer-resize"
              role="separator"
              aria-orientation="vertical"
              aria-label={labels.explorerTitle}
              onPointerDown={startResize}
              onPointerMove={resizeSidebar}
              onPointerUp={endResize}
              onLostPointerCapture={endResize}
            />
            <div className="branch-graph-dialog-body">
              {loading ? (
                <p className="branch-graph-message">{labels.loading}</p>
              ) : error && !revisions?.length ? (
                <p className="branch-graph-message">{labels.failed}</p>
              ) : revisions?.length ? (
                <>
                  <BranchGraphCanvas
                    branches={branchList}
                    visibleBranchIds={loadedGraphBranchIds}
                    revisions={revisions}
                    currentBranch={graphCurrentBranch}
                    currentRevisionId={currentRevisionId}
                    widenedGapAfterRevisionNumbers={
                      widenedGapAfterRevisionNumbers
                    }
                    selectedBranchId={graphSelectedBranchId}
                    pulseBranchId={pulseBranchId}
                    focusRequest={focusRequest}
                    locale={locale}
                    labels={labels}
                    defaultBranchId={defaultBranchId}
                    onSelectBranch={selectBranchLabel}
                    onOpenBranch={switchBranch}
                    onArchiveBranch={canWrite ? archiveBranch : undefined}
                    onClearBranchSelection={() => {
                      setGraphSelectedBranchId(null);
                      setPulseBranchId(null);
                    }}
                  />
                </>
              ) : (
                <p className="branch-graph-message">{labels.empty}</p>
              )}
            </div>
          </div>
        </div>
      </dialog>
      <NewBranchDialog
        open={createBranchOpen}
        basePath={basePath}
        branches={visibleBranches}
        defaultBranchId={
          visibleBranches.find(
            (branch) => branch.name === graphCurrentBranch,
          )?.id ??
          defaultBranchId
        }
        labels={labels}
        onClose={() => setCreateBranchOpen(false)}
        onCreated={async () => {
          setCreateBranchOpen(false);
          await reloadBranches();
        }}
      />
    </>
  );
}

function NewBranchDialog({
  open,
  basePath,
  branches,
  defaultBranchId,
  labels,
  onClose,
  onCreated,
}: {
  open: boolean;
  basePath: string;
  branches: BranchSummary[];
  defaultBranchId: string;
  labels: BranchGraphLabels;
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [baseBranchId, setBaseBranchId] = useState(defaultBranchId);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setBaseBranchId(defaultBranchId);
    setSubmitting(false);
    setError(null);
  }, [defaultBranchId, open]);

  if (!open) return null;

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await clientApi(`${basePath}/branches`, {
        method: "POST",
        body: JSON.stringify({
          name: trimmed,
          baseBranchId,
        }),
      });
      await onCreated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="branch-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="branch-dialog-panel" role="dialog" aria-modal="true">
        <header>
          <strong>{labels.newBranch}</strong>
          <button type="button" onClick={onClose} aria-label={labels.close}>
            ×
          </button>
        </header>
        <label>
          <span>{labels.parentBranch}</span>
          <select
            value={baseBranchId}
            onChange={(event) => setBaseBranchId(event.target.value)}
            disabled={submitting}
          >
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{labels.branchName}</span>
          <input
            autoFocus
            value={name}
            maxLength={255}
            placeholder="feature/my-branch"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void create();
              }
            }}
            disabled={submitting}
          />
        </label>
        {error ? <p className="branch-dialog-error">{error}</p> : null}
        <footer>
          <button type="button" onClick={onClose} disabled={submitting}>
            {labels.cancel}
          </button>
          <button
            type="button"
            className="is-primary"
            onClick={() => void create()}
            disabled={!name.trim() || submitting}
          >
            {labels.create}
          </button>
        </footer>
      </div>
    </div>
  );
}

function BranchGraphCanvas({
  branches,
  visibleBranchIds,
  revisions,
  currentBranch,
  currentRevisionId,
  widenedGapAfterRevisionNumbers,
  selectedBranchId,
  pulseBranchId,
  focusRequest,
  locale,
  labels,
  defaultBranchId,
  onSelectBranch,
  onOpenBranch,
  onArchiveBranch,
  onClearBranchSelection,
}: {
  branches: BranchSummary[];
  visibleBranchIds: ReadonlySet<string>;
  revisions: RevisionSummary[];
  currentBranch: string;
  currentRevisionId?: string | undefined;
  widenedGapAfterRevisionNumbers?: readonly number[] | undefined;
  selectedBranchId: string | null;
  pulseBranchId: string | null;
  focusRequest: { branchId: string; seq: number } | null;
  locale: string;
  labels: BranchGraphLabels;
  defaultBranchId: string;
  onSelectBranch: (branch: BranchSummary) => void;
  onOpenBranch: (branch: BranchSummary) => void;
  onArchiveBranch: ((branch: BranchSummary) => void | Promise<void>) | undefined;
  onClearBranchSelection: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    viewport: Viewport;
  } | null>(null);
  const fittedRef = useRef(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [viewport, setViewport] = useState<Viewport>({
    x: 0,
    y: 0,
    scale: 1,
  });
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(
    null,
  );
  const [capsuleDetailsRevisionId, setCapsuleDetailsRevisionId] = useState<
    string | null
  >(null);
  const [hoveredRevisionId, setHoveredRevisionId] = useState<string | null>(
    null,
  );
  const [dragging, setDragging] = useState(false);
  const [labelMenu, setLabelMenu] = useState<{
    branchId: string;
    x: number;
    y: number;
  } | null>(null);
  const currentBranchId =
    branches.find((branch) => branch.name === currentBranch)?.id ?? null;
  const layout = useMemo(
    () =>
      buildBranchGraph(
        revisions,
        branches,
        locale,
        currentBranch,
        visibleBranchIds,
        currentRevisionId,
        widenedGapAfterRevisionNumbers
          ? new Set(widenedGapAfterRevisionNumbers)
          : undefined,
      ),
    [
      branches,
      currentBranch,
      currentRevisionId,
      locale,
      revisions,
      visibleBranchIds,
      widenedGapAfterRevisionNumbers,
    ],
  );
  const repeatedLabels = useMemo(
    () =>
      computeBranchGraphLabels(
        layout,
        branches,
        currentBranch,
        Math.max(size.width, 320),
      ),
    [branches, currentBranch, layout, size.width],
  );
  const labelsToRender = useMemo(() => {
    const seen = new Set<string>();
    return [...layout.staticLabels, ...repeatedLabels].filter((label) => {
      const key = `${label.branchId}:${label.x}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [layout.staticLabels, repeatedLabels]);

  useEffect(() => {
    if (!labelMenu) return;
    const close = (event: MouseEvent) => {
      if (!(event.target as Element).closest(".branch-graph-context-menu")) {
        setLabelMenu(null);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLabelMenu(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [labelMenu]);

  const fit = useCallback(() => {
    if (!size.width || !size.height) return;
    const currentTip =
      currentRevisionId ??
      branches.find((branch) => branch.name === currentBranch)?.latest;
    const target =
      layout.nodeById.get(currentTip ?? "") ??
      layout.nodes
        .filter(
          (node): node is BranchGraphRevisionNode =>
            node.type === "revision",
        )
        .reduce<BranchGraphRevisionNode | null>(
          (rightmost, node) =>
            !rightmost || node.x > rightmost.x ? node : rightmost,
          null,
        );
    if (target) {
      setViewport({
        x: size.width / 2 - target.x,
        y:
          DATE_AXIS_HEIGHT +
          (size.height - DATE_AXIS_HEIGHT) / 2 -
          target.y,
        scale: 1,
      });
    }
  }, [branches, currentBranch, currentRevisionId, layout, size]);

  const centerNode = useCallback(
    (node: BranchGraphLayout["nodes"][number] | undefined) => {
      if (!node || !size.width || !size.height) return;
      setViewport((current) => ({
        ...current,
        x: size.width / 2 - node.x * current.scale,
        y:
          DATE_AXIS_HEIGHT +
          (size.height - DATE_AXIS_HEIGHT) / 2 -
          node.y * current.scale,
      }));
    },
    [size.height, size.width],
  );

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const updateSize = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (
      fittedRef.current ||
      !layout.nodes.length ||
      !size.width ||
      !size.height
    ) {
      return;
    }
    fittedRef.current = true;
    fit();
  }, [fit, layout.nodes.length, size.height, size.width]);

  useEffect(() => {
    if (!focusRequest) return;
    const branch = branches.find(
      (candidate) => candidate.id === focusRequest.branchId,
    );
    if (!branch) return;
    centerNode(layout.nodeById.get(branch.latest));
  }, [branches, centerNode, focusRequest, layout.nodeById]);

  const zoomAround = useCallback(
    (nextScale: number, clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const scale = Math.min(
        MAX_GRAPH_ZOOM,
        Math.max(0.1, nextScale),
      );
      const pointerX = clientX - rect.left;
      const pointerY = clientY - rect.top;
      setViewport((current) => {
        const worldX = (pointerX - current.x) / current.scale;
        const worldY = (pointerY - current.y) / current.scale;
        return {
          x: pointerX - worldX * scale,
          y: pointerY - worldY * scale,
          scale,
        };
      });
    },
    [],
  );

  const zoomFromCenter = (factor: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    zoomAround(
      viewport.scale * factor,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
  };

  const handleWheel = (event: ReactWheelEvent<SVGSVGElement>) => {
    event.preventDefault();
    zoomAround(
      viewport.scale * Math.exp(-event.deltaY * 0.0015),
      event.clientX,
      event.clientY,
    );
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button === 0) {
      dragRef.current = null;
      return;
    }
    if (event.button !== 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      viewport,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (
      !drag ||
      drag.pointerId !== event.pointerId ||
      (event.buttons & 2) === 0
    ) {
      return;
    }
    setViewport({
      ...drag.viewport,
      x: drag.viewport.x + event.clientX - drag.x,
      y: drag.viewport.y + event.clientY - drag.y,
    });
  };

  const endDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      setDragging(false);
    }
  };

  const datePanels = useMemo(() => {
    const centers = layout.dates.map(
      (date) => ((date.minX + date.maxX) / 2) * viewport.scale + viewport.x,
    );
    return layout.dates.map((date, index) => {
      const center = centers[index]!;
      const left =
        index === 0 ? 0 : Math.max(0, (centers[index - 1]! + center) / 2);
      const right =
        index === layout.dates.length - 1
          ? size.width
          : Math.min(size.width, (center + centers[index + 1]!) / 2);
      return { ...date, left, right };
    });
  }, [layout.dates, size.width, viewport.scale, viewport.x]);

  const detailsRevisionId =
    selectedRevisionId ?? capsuleDetailsRevisionId;
  const selectedRevision = detailsRevisionId
    ? revisions.find((revision) => revision.signature === detailsRevisionId)
    : null;
  const selectedNode = detailsRevisionId
    ? layout.nodeById.get(detailsRevisionId)
    : undefined;
  const selectedBranchName = selectedRevision
    ? branches.find((branch) => branch.id === selectedRevision.branchId)?.name
    : undefined;

  return (
    <div className="branch-graph-canvas" ref={containerRef}>
      <svg
        className={`branch-graph-svg ${dragging ? "is-dragging" : ""}`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onContextMenu={(event) => event.preventDefault()}
        onClick={(event) => {
          if (
            event.target === event.currentTarget ||
            (event.target as Element).closest("[data-branch-graph-background]")
          ) {
            setSelectedRevisionId(null);
            setCapsuleDetailsRevisionId(null);
            onClearBranchSelection();
          }
        }}
        role="img"
        aria-label={labels.title}
      >
        <defs>
          <pattern
            id="branch-graph-grid"
            width={12 * viewport.scale}
            height={12 * viewport.scale}
            patternUnits="userSpaceOnUse"
            x={viewport.x % (12 * viewport.scale)}
            y={viewport.y % (12 * viewport.scale)}
          >
            <path d="M 12 0 L 0 0 0 12" fill="none" />
          </pattern>
          <pattern
            id="branch-graph-major-grid"
            width={96 * viewport.scale}
            height={96 * viewport.scale}
            patternUnits="userSpaceOnUse"
            x={viewport.x % (96 * viewport.scale)}
            y={viewport.y % (96 * viewport.scale)}
          >
            <path d="M 96 0 L 0 0 0 96" fill="none" />
          </pattern>
        </defs>
        <rect
          data-branch-graph-background
          width={size.width}
          height={size.height}
          fill="url(#branch-graph-grid)"
        />
        <rect
          data-branch-graph-background
          width={size.width}
          height={size.height}
          fill="url(#branch-graph-major-grid)"
        />
        <g
          transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.scale})`}
        >
          {layout.edges.map((edge) => (
            <path
              className={`branch-graph-edge ${
                edge.ownerBranchId === pulseBranchId ? "is-pulsing" : ""
              }`}
              d={edge.path}
              key={edge.id}
              stroke={edge.color}
              strokeWidth={edge.ownerBranchId === currentBranchId ? 4 : 2}
            />
          ))}
          {layout.nodes
            .filter(
              (node): node is BranchGraphRevisionNode =>
                node.type === "revision",
            )
            .map((node) => (
              <RevisionGraphNode
                key={node.id}
                node={node}
                currentBranchId={currentBranchId}
                viewedBranchId={selectedBranchId}
                pulsing={node.branchId === pulseBranchId}
                hovered={node.id === hoveredRevisionId}
                selected={node.id === selectedRevisionId}
              />
            ))}
          {layout.archiveIcons.map((icon) => (
            <g
              className="branch-graph-archive-icon"
              key={icon.anchorNodeId}
              transform={`translate(${icon.x} ${icon.y})`}
            >
              <title>
                {icon.branchIds
                  .map(
                    (branchId) =>
                      branches.find((branch) => branch.id === branchId)?.name ??
                      branchId,
                  )
                  .join(", ")}
              </title>
              <line x1={0} x2={0} y1={-21} y2={-9} />
              <rect x={-9} y={-9} width={18} height={18} rx={4} />
              <path d="M-5 -4H5M-1.5 -4V5H1.5V-4" />
              {icon.branchIds.length > 1 ? (
                <g className="branch-graph-archive-badge">
                  <circle cx={9} cy={-9} r={6} />
                  <text x={9} y={-9} dominantBaseline="central">
                    {icon.branchIds.length}
                  </text>
                </g>
              ) : null}
            </g>
          ))}
          {layout.nodes
            .filter(
              (node): node is BranchGraphRevisionNode =>
                node.type === "revision",
            )
            .map((node) => (
              <circle
                key={`hit:${node.id}`}
                className={`branch-graph-node-hit ${
                  node.id === selectedRevisionId ? "is-selected" : ""
                }`}
                cx={node.x}
                cy={node.y}
                r={14}
                role="button"
                tabIndex={0}
                aria-label={`${node.message || "—"} · ${
                  node.committedBy || node.createdBy
                }`}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseEnter={() => setHoveredRevisionId(node.id)}
                onMouseLeave={() => setHoveredRevisionId(null)}
                onClick={(event) => {
                  event.stopPropagation();
                  onClearBranchSelection();
                  setCapsuleDetailsRevisionId(null);
                  setSelectedRevisionId(node.id);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  onClearBranchSelection();
                  setCapsuleDetailsRevisionId(null);
                  setSelectedRevisionId(node.id);
                }}
              >
                <title>
                  {node.message || "—"}
                  {"\n"}
                  {node.committedBy || node.createdBy}
                  {" · "}
                  {new Date(node.timestamp).toLocaleString(locale)}
                </title>
              </circle>
            ))}
          {labelsToRender.map((label) => (
            <GraphBranchLabel
              key={`${label.branchId}:${label.x}`}
              label={label}
              selected={label.branchId === selectedBranchId}
              pulsing={label.branchId === pulseBranchId}
              onSelect={() => {
                const branch = branches.find(
                  (candidate) => candidate.id === label.branchId,
                );
                if (branch) {
                  setSelectedRevisionId(null);
                  onSelectBranch(branch);
                  if (branch.latest) {
                    setCapsuleDetailsRevisionId(branch.latest);
                  }
                }
              }}
              onOpen={() => {
                const branch = branches.find(
                  (candidate) => candidate.id === label.branchId,
                );
                if (branch) onOpenBranch(branch);
              }}
              onContextMenu={(event) => {
                const rect = containerRef.current?.getBoundingClientRect();
                if (!rect) return;
                event.preventDefault();
                setLabelMenu({
                  branchId: label.branchId,
                  x: event.clientX,
                  y: event.clientY,
                });
              }}
            />
          ))}
        </g>
        <g className="branch-graph-date-grid">
          {datePanels.slice(1).map((date) => (
            <line
              key={date.key}
              x1={date.left}
              x2={date.left}
              y1={DATE_AXIS_HEIGHT}
              y2={size.height}
            />
          ))}
        </g>
        <g className="branch-graph-date-axis">
          <rect width={size.width} height={DATE_AXIS_HEIGHT} />
          {datePanels.map((date) => (
            <g key={date.key}>
              <line
                x1={date.left}
                x2={date.left}
                y1={0}
                y2={DATE_AXIS_HEIGHT}
              />
              {date.right - date.left > 64 ? (
                <text x={date.left + 8} y={20}>
                  {date.label}
                </text>
              ) : null}
            </g>
          ))}
        </g>
      </svg>
      {selectedRevision ? (
        <div
          className="branch-graph-node-details"
          style={{
            left: Math.max(
              12,
              Math.min(
                size.width - 372,
                (selectedNode?.x ?? 0) * viewport.scale + viewport.x + 18,
              ),
            ),
            top: Math.max(
              DATE_AXIS_HEIGHT + 12,
              Math.min(
                size.height - 126,
                (selectedNode?.y ?? 0) * viewport.scale + viewport.y + 18,
              ),
            ),
          }}
        >
          <strong>{selectedRevision.message || "—"}</strong>
          <span>
            {selectedRevision.committedBy || selectedRevision.createdBy} ·{" "}
            {new Date(selectedRevision.timestamp).toLocaleString(locale)}
          </span>
          <span>
            {selectedBranchName ?? selectedRevision.branchId} · #
            {selectedRevision.number}
          </span>
          <code>{selectedRevision.signature.slice(0, 12)}</code>
        </div>
      ) : null}
      <div className="branch-graph-controls">
        <button
          type="button"
          onClick={() => zoomFromCenter(1.5)}
          disabled={viewport.scale >= MAX_GRAPH_ZOOM - 0.001}
          aria-label={labels.zoomIn}
        >
          +
        </button>
        <button
          type="button"
          onClick={() => zoomFromCenter(1 / 1.5)}
          disabled={viewport.scale <= 0.101}
          aria-label={labels.zoomOut}
        >
          −
        </button>
        <button type="button" onClick={fit} aria-label={labels.fit}>
          <FitIcon />
        </button>
      </div>
      {labelMenu && onArchiveBranch ? (
        <div
          className="branch-graph-context-menu"
          role="menu"
          style={{ left: labelMenu.x, top: labelMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            disabled={
              labelMenu.branchId === defaultBranchId ||
              labelMenu.branchId === currentBranchId
            }
            onClick={() => {
              const branch = branches.find(
                (candidate) => candidate.id === labelMenu.branchId,
              );
              setLabelMenu(null);
              if (branch) void onArchiveBranch(branch);
            }}
          >
            {labels.archive}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function RevisionGraphNode({
  node,
  currentBranchId,
  viewedBranchId,
  pulsing,
  hovered,
  selected,
}: {
  node: BranchGraphRevisionNode;
  currentBranchId: string | null;
  viewedBranchId: string | null;
  pulsing: boolean;
  hovered: boolean;
  selected: boolean;
}) {
  const current = node.branchId === currentBranchId;
  const viewed = node.branchId === viewedBranchId;
  const mixed = node.isBranchingPoint && node.isMergingPoint;
  return (
    <g
      className="branch-graph-node"
      data-pulse={pulsing ? "" : undefined}
      data-hovered={hovered ? "" : undefined}
      data-selected={selected ? "" : undefined}
      transform={`translate(${node.x} ${node.y})`}
    >
      {mixed ? (
        <>
          <rect
            className="branch-graph-node-pill"
            x={-BRANCH_GRAPH_CAPSULE_WIDTH / 2}
            y={-BRANCH_GRAPH_CAPSULE_HEIGHT / 2}
            width={BRANCH_GRAPH_CAPSULE_WIDTH}
            height={BRANCH_GRAPH_CAPSULE_HEIGHT}
            rx={12}
            fill="#171717"
            stroke={selected ? "#fff" : node.color}
            strokeWidth={2}
          />
          <EventIcon x={0} y={0} kind="branch" />
        </>
      ) : node.isMergingPoint || node.isBranchingPoint ? (
        <>
          <circle
            className="branch-graph-event-node"
            r={12}
            fill="#1a1a1a"
            stroke={selected ? "#fff" : node.color}
            strokeWidth={3}
          />
          <EventIcon
            x={0}
            y={0}
            kind={node.isMergingPoint ? "merge" : "branch"}
          />
        </>
      ) : (
        <circle
          r={12}
          fill={current || viewed ? node.innerColor : node.color}
          stroke={selected ? "#fff" : node.color}
          strokeWidth={3}
        />
      )}
      {(current || viewed) &&
      !mixed &&
      !node.isMergingPoint &&
      !node.isBranchingPoint ? (
        <text className="branch-graph-node-text" y={4}>
          {node.authorInitial}
        </text>
      ) : null}
      {node.isCurrent ? (
        <circle
          className="branch-graph-current-dot"
          cx={8.5}
          cy={8.5}
          r={5}
        />
      ) : null}
    </g>
  );
}

function EventIcon({
  x,
  y,
  kind,
}: {
  x: number;
  y: number;
  kind: "branch" | "merge";
}) {
  return (
    <g
      transform={`translate(${x} ${y}) scale(.5) translate(-12 -12)`}
      fill="#fff"
    >
      {kind === "branch" ? (
        <>
          <path d="M15 8H11V16H15V18H10L9.9 18C9.43 17.95 9.05 17.57 9 17.1L9 17V7C9 6.45 9.45 6 10 6H15V8Z" />
          <rect x="5" y="11" width="4" height="2" />
          <path d="M15 10L19 7L15 4V10Z" />
          <path d="M15 20L19 17L15 14V20Z" />
        </>
      ) : (
        <>
          <path d="M14 20H10V17H6L12 10.5L18 17H14V20Z" />
          <path d="M10 8V4H14V8H19L15.5 12L12 8L8.5 12L5 8H10Z" />
        </>
      )}
    </g>
  );
}

let labelMeasureContext: CanvasRenderingContext2D | null | undefined;

function textWidth(text: string) {
  if (typeof document !== "undefined") {
    if (labelMeasureContext === undefined) {
      labelMeasureContext = document.createElement("canvas").getContext("2d");
    }
    if (labelMeasureContext) {
      labelMeasureContext.font = "12px Roboto, sans-serif";
      return labelMeasureContext.measureText(text).width;
    }
  }
  return [...text].reduce(
    (width, character) =>
      width + (character.codePointAt(0)! > 0xff ? 12 : 7),
    0,
  );
}

function fitLabelText(name: string, maxWidth: number) {
  if (textWidth(name) <= maxWidth) return name;
  let result = "";
  for (const character of name) {
    if (textWidth(`${result}${character}…`) > maxWidth) break;
    result += character;
  }
  return result ? `${result}…` : "";
}

function GraphBranchLabel({
  label,
  selected,
  pulsing,
  onSelect,
  onOpen,
  onContextMenu,
}: {
  label: BranchGraphLabel;
  selected: boolean;
  pulsing: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onContextMenu: (event: ReactMouseEvent<SVGGElement>) => void;
}) {
  const clipId = useId();
  const iconWidth = label.isCurrent ? 16 : 0;
  const width = Math.min(
    label.maxWidth,
    Math.max(20, textWidth(label.name) + 8 + iconWidth),
  );
  const text = fitLabelText(label.name, Math.max(0, width - 8 - iconWidth));
  if (!text) return null;
  return (
    <g
      className={`branch-graph-label ${selected ? "is-selected" : ""}`}
      data-pulse={pulsing ? "" : undefined}
      transform={`translate(${label.x} ${label.y})`}
      role="button"
      tabIndex={0}
      aria-label={label.name}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onSelect();
      }}
    >
      <title>{label.name}</title>
      <defs>
        <clipPath id={clipId}>
          <rect
            x={-width / 2}
            y={-10}
            width={width}
            height={20}
            rx={10}
          />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect
          x={-width / 2}
          y={-10}
          width={width}
          height={20}
          rx={10}
          fill={selected ? "#fff" : label.color}
        />
        {selected ? (
          <rect
            x={-width / 2 + 2}
            y={-8}
            width={Math.max(0, width - 4)}
            height={16}
            rx={8}
            fill={label.color}
          />
        ) : null}
        <text x={-width / 2 + 4} y={4}>
          {text}
        </text>
      </g>
    </g>
  );
}

function EyeIcon({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} -6)`} className="branch-graph-label-eye">
      <path d="M8.083 4c-4.5 0-7.5 4.5-7.5 4.5s3 4.5 7.5 4.5 7.5-4.5 7.5-4.5-3-4.5-7.5-4.5Z" />
      <circle cx="8.103" cy="8.5" r="1.25" />
    </g>
  );
}

function FitIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" />
    </svg>
  );
}

function BranchIcon() {
  return (
    <svg
      className="repo-ref-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <circle cx="6" cy="5" r="2" />
      <circle cx="6" cy="19" r="2" />
      <circle cx="18" cy="7" r="2" />
      <path d="M6 7v10M8 17h2a8 8 0 0 0 8-8" />
    </svg>
  );
}
