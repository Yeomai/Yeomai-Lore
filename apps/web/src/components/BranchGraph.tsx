"use client";

import type { BranchSummary, RevisionSummary } from "@lore-portal/shared";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  BRANCH_GRAPH_BRANCH_COLOR,
  buildBranchGraph,
} from "../lib/branch-graph";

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
}

interface BranchGraphProps {
  basePath: string;
  branches: BranchSummary[];
  currentBranch: string;
  locale: string;
  labels: BranchGraphLabels;
}

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

const DATE_AXIS_HEIGHT = 44;

export function BranchGraph({
  basePath,
  branches,
  currentBranch,
  locale,
  labels,
}: BranchGraphProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [revisions, setRevisions] = useState<RevisionSummary[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (revisions || loading) return;
    setLoading(true);
    setError(false);
    try {
      // shortcut: reads every branch history on open; add paged branch walks when large repositories become slow.
      const histories = await Promise.all(
        branches.map(async (branch) => {
          const response = await fetch(
            `${basePath}/revision-graph?${new URLSearchParams({
              branch: branch.name,
            })}`,
            { cache: "no-store" },
          );
          if (!response.ok) throw new Error("Branch graph request failed");
          return (await response.json()) as BranchGraphResponse;
        }),
      );
      setRevisions(
        [
          ...new Map(
            histories
              .flatMap((history) => history.revisions)
              .map((revision) => [revision.signature, revision]),
          ).values(),
        ],
      );
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [basePath, branches, loading, revisions]);

  const open = useCallback(() => {
    dialogRef.current?.showModal();
    void load();
  }, [load]);

  return (
    <>
      <button
        type="button"
        className="repo-ref-count repo-ref-count-link branch-graph-trigger"
        onClick={open}
        aria-haspopup="dialog"
      >
        <BranchIcon />
        <strong>{branches.length}</strong>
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
              <h2>{currentBranch}</h2>
            </div>
            <button
              type="button"
              className="dialog-close"
              onClick={() => dialogRef.current?.close()}
              aria-label={labels.close}
            >
              ×
            </button>
          </header>
          <div className="branch-graph-dialog-body">
            {loading ? (
              <p className="branch-graph-message">{labels.loading}</p>
            ) : error ? (
              <p className="branch-graph-message">{labels.failed}</p>
            ) : revisions?.length ? (
              <BranchGraphCanvas
                branches={branches}
                revisions={revisions}
                currentBranch={currentBranch}
                locale={locale}
                labels={labels}
              />
            ) : (
              <p className="branch-graph-message">{labels.empty}</p>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}

function BranchGraphCanvas({
  branches,
  revisions,
  currentBranch,
  locale,
  labels,
}: {
  branches: BranchSummary[];
  revisions: RevisionSummary[];
  currentBranch: string;
  locale: string;
  labels: BranchGraphLabels;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    viewport: Viewport;
  } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [viewport, setViewport] = useState<Viewport>({
    x: 0,
    y: 0,
    scale: 1,
  });
  const layout = useMemo(
    () => buildBranchGraph(revisions, branches, locale, currentBranch),
    [branches, currentBranch, locale, revisions],
  );

  const fit = useCallback(() => {
    if (!size.width || !size.height) return;
    const graphWidth = layout.maxX - layout.minX;
    const graphHeight = layout.maxY - layout.minY;
    const graphViewportHeight = size.height - DATE_AXIS_HEIGHT;
    const scale = Math.min(
      1.15,
      (size.width - 32) / Math.max(graphWidth, 1),
      (graphViewportHeight - 32) / Math.max(graphHeight, 1),
    );
    setViewport({
      x:
        (size.width - graphWidth * scale) / 2 -
        layout.minX * scale,
      y:
        DATE_AXIS_HEIGHT +
        (graphViewportHeight - graphHeight * scale) / 2 -
        layout.minY * scale,
      scale,
    });
  }, [layout, size]);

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
    fit();
  }, [fit]);

  const zoomAround = useCallback(
    (nextScale: number, clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const scale = Math.min(2.4, Math.max(0.12, nextScale));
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

  const handlePointerDown = (
    event: ReactPointerEvent<SVGSVGElement>,
  ) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      viewport,
    };
  };

  const handlePointerMove = (
    event: ReactPointerEvent<SVGSVGElement>,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setViewport({
      ...drag.viewport,
      x: drag.viewport.x + event.clientX - drag.x,
      y: drag.viewport.y + event.clientY - drag.y,
    });
  };

  const endDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const datePanels = useMemo(() => {
    const centers = layout.dates.map(
      (date) =>
        ((date.minX + date.maxX) / 2) * viewport.scale + viewport.x,
    );
    return layout.dates.map((date, index) => {
      const center = centers[index]!;
      const left =
        index === 0
          ? 0
          : Math.max(0, (centers[index - 1]! + center) / 2);
      const right =
        index === layout.dates.length - 1
          ? size.width
          : Math.min(size.width, (center + centers[index + 1]!) / 2);
      return { ...date, left, right };
    });
  }, [layout.dates, size.width, viewport.scale, viewport.x]);

  return (
    <div className="branch-graph-canvas" ref={containerRef}>
      {/* shortcut: renders every loaded revision; add viewport culling for large histories. */}
      <svg
        className="branch-graph-svg"
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        role="img"
        aria-label={labels.title}
      >
        <defs>
          <pattern
            id="branch-graph-grid"
            width="44"
            height="52"
            patternUnits="userSpaceOnUse"
          >
            <path d="M 44 0 L 0 0 0 52" fill="none" stroke="currentColor" />
          </pattern>
        </defs>
        <g
          transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.scale})`}
        >
          <rect
            className="branch-graph-grid"
            x={layout.minX}
            y={layout.minY}
            width={layout.maxX - layout.minX}
            height={layout.maxY - layout.minY}
            fill="url(#branch-graph-grid)"
          />
          {layout.labels.map((label) =>
            label.originPath ? (
              <path
                className="branch-graph-edge"
                key={`${label.branchId}:origin`}
                d={label.originPath}
                stroke={label.color}
              />
            ) : null,
          )}
          {layout.edges.map((edge) => (
            <path
              className="branch-graph-edge"
              d={edge.path}
              key={`${edge.from.signature}:${edge.to.signature}`}
              stroke={edge.color}
            />
          ))}
          {layout.labels.map((label) => {
            const width = label.width;
            return (
              <g
                className={`branch-graph-label ${
                  label.isCurrent ? "is-current" : ""
                }`}
                key={label.branchId}
                transform={`translate(${label.x - width} ${label.y - 13})`}
              >
                <rect width={width} height={26} rx={4} fill={label.color} />
                <text x={12} y={17}>
                  {label.name}
                </text>
                {label.isCurrent ? (
                  <path
                    className="branch-graph-label-check"
                    d={`M ${width - 17} 8 L ${width - 12} 13 L ${width - 5} 5`}
                  />
                ) : null}
                <path
                  d={`M ${width} 13 L ${width + label.connectorLength} 13`}
                  className="branch-graph-label-line"
                />
              </g>
            );
          })}
          {layout.nodes.map((node) => (
            <g
              className="branch-graph-node"
              key={node.signature}
              transform={`translate(${node.x} ${node.y})`}
            >
              {node.isBranchingPoint && node.isMergingPoint ? (
                <>
                  <rect
                    className="branch-graph-node-mixed"
                    x={-22}
                    y={-12}
                    width={44}
                    height={24}
                    rx={12}
                  />
                  <MergeIcon x={-10} />
                  <line x1={0} x2={0} y1={-6} y2={6} />
                  <BranchIcon x={10} />
                </>
              ) : node.isMergingPoint || node.isBranchingPoint ? (
                <>
                  <circle
                    className="branch-graph-event-node"
                    r={12}
                    fill="#171a1e"
                    stroke={node.nodeColor}
                  />
                  {node.isMergingPoint ? (
                    <MergeIcon x={0} />
                  ) : (
                    <BranchIcon x={0} />
                  )}
                </>
              ) : (
                <>
                  <circle r={12} fill={node.nodeColor} />
                  <text y={4}>
                    {(node.committedBy || node.createdBy || "?")
                      .slice(0, 1)
                      .toUpperCase()}
                  </text>
                </>
              )}
              {node.isCurrent ? (
                <circle
                  className="branch-graph-current-dot"
                  cx={9}
                  cy={9}
                  r={3.5}
                />
              ) : null}
              <title>
                {node.message || "—"}
                {"\n"}
                {node.committedBy || node.createdBy}
                {" · "}
                {new Date(node.timestamp).toLocaleString(locale)}
              </title>
            </g>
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
              <rect
                x={date.left}
                y={2}
                width={Math.max(0, date.right - date.left - 2)}
                height={40}
              />
              {date.right - date.left > 64 ? (
                <text x={date.left + 8} y={23}>
                  {date.label}
                </text>
              ) : null}
            </g>
          ))}
        </g>
      </svg>
      <div className="branch-graph-controls">
        <button
          type="button"
          onClick={() => zoomFromCenter(1.35)}
          aria-label={labels.zoomIn}
        >
          +
        </button>
        <button
          type="button"
          onClick={() => zoomFromCenter(1 / 1.35)}
          aria-label={labels.zoomOut}
        >
          −
        </button>
        <button type="button" onClick={fit} aria-label={labels.fit}>
          <FitIcon />
        </button>
      </div>
    </div>
  );
}

function FitIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" />
    </svg>
  );
}

function MergeIcon({ x }: { x: number }) {
  return (
    <path
      className="branch-graph-node-icon"
      transform={`translate(${x - 6} -6)`}
      d="M9 15H5v-2H2l4-5 4 5H9v2Zm0-9V3h3v3h4l-3 3-3-3-3 3-3-3h5Z"
    />
  );
}

function GraphBranchIcon({ x }: { x: number }) {
  return (
    <path
      className="branch-graph-node-icon"
      transform={`translate(${x - 6} -6)`}
      d="M10 6H7v6h3v2H6V5h4V3l4 3-4 3V6ZM3 7h2v2H3V7Zm0 6h2v2H3v-2Z"
    />
  );
}

function BranchIcon({ x }: { x?: number }) {
  if (x === undefined) {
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
  return <GraphBranchIcon x={x} />;
}
