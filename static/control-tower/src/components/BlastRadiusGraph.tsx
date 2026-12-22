import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchIncidentGraph } from '../api/bridgeClient';
import type {
  BlastRadiusAssessment,
  DependencyGraphResult,
  EpicBlastImpact,
  GraphDataSource,
  GraphNode,
  GraphNodeType,
  IncidentSummaryRow,
  PartBlastImpact,
  ResolverFailure,
  Severity,
} from '../types/controlTower';
import { formatCompactUsd, formatUnits } from '../utils/dashboardModel';
import {
  computeLayeredGraphLayout,
  traceConnectedSubgraph,
} from '../utils/graphLayout';
import { NodeDetailDrawer } from './NodeDetailDrawer';

export interface BlastRadiusGraphProps {
  readonly incidents: ReadonlyArray<IncidentSummaryRow>;
  readonly selectedIncidentKey: string | null;
  readonly onSelectIncidentKey: (incidentKey: string) => void;
  readonly selectedNode: GraphNode | null;
  readonly onSelectNode: (node: GraphNode | null) => void;
  readonly onOpenSimulator: (incidentKey: string, partNumber?: string) => void;
  readonly onMitigationSuccess: () => void;
  readonly onNotify: (message: string, tone?: 'success' | 'info') => void;
}

const COLUMN_PILLS: ReadonlyArray<{ readonly num: number; readonly label: string }> = [
  { num: 1, label: 'Alert & Supplier' },
  { num: 2, label: 'Missing Component' },
  { num: 3, label: 'Confluence Spec' },
  { num: 4, label: 'Stalled Factory Epic' },
];

const DATA_SOURCE_LABELS: Readonly<Record<GraphDataSource, string>> = {
  TEAMWORK_GRAPH: 'Teamwork Graph',
  REST_FALLBACK: 'REST Fallback',
  KVS_HYBRID: 'KVS Hybrid',
};

const NODE_CATEGORY_META: Readonly<
  Record<GraphNodeType, { readonly label: string; readonly colorHex: string; readonly shortLegend: string }>
> = {
  INCIDENT: { label: 'ALERT', colorHex: '#DC2626', shortLegend: 'Incident' },
  SUPPLIER: { label: 'SUPPLIER', colorHex: '#D97706', shortLegend: 'Supplier' },
  PART: { label: 'COMPONENT', colorHex: '#2563EB', shortLegend: 'Part' },
  BOM_DOC: { label: 'CONFLUENCE SPEC', colorHex: '#7C3AED', shortLegend: 'Confluence Spec' },
  EPIC: { label: 'FACTORY EPIC', colorHex: '#059669', shortLegend: 'Factory Epic' },
  OWNER: { label: 'OWNER', colorHex: '#0284C7', shortLegend: 'Owner' },
};

const MIN_ZOOM = 0.55;
const MAX_ZOOM = 1.75;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, maxLen - 1)}…`;
}

function renderNodeSvgIcon(type: GraphNodeType, colorHex: string) {
  switch (type) {
    case 'INCIDENT':
      return (
        <path
          d="M6.5 1.5L11.8 10.8H1.2L6.5 1.5Z M6.5 4.8V7.6"
          stroke={colorHex}
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      );
    case 'SUPPLIER':
      return (
        <path
          d="M1.5 4.5L6.5 1.5L11.5 4.5V9.5L6.5 12L1.5 9.5V4.5Z M1.5 4.5L6.5 7.2L11.5 4.5"
          stroke={colorHex}
          strokeWidth="1.35"
          strokeLinejoin="round"
          fill="none"
        />
      );
    case 'PART':
      return (
        <rect
          x="2"
          y="2"
          width="9"
          height="9"
          rx="2"
          stroke={colorHex}
          strokeWidth="1.4"
          fill="none"
        />
      );
    case 'BOM_DOC':
      return (
        <path
          d="M3 1.5H8.5L11 4V11.5H3V1.5Z M5 6H9 M5 8.5H8.2"
          stroke={colorHex}
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      );
    case 'EPIC':
      return (
        <path
          d="M2 11V5.5L5.5 7.5V5.5L9 7.5V3H11.5V11H2Z"
          stroke={colorHex}
          strokeWidth="1.35"
          strokeLinejoin="round"
          fill="none"
        />
      );
    case 'OWNER':
      return (
        <path
          d="M6.5 6.2A2.2 2.2 0 1 0 6.5 1.8A2.2 2.2 0 0 0 6.5 6.2ZM2.2 11.2C2.4 9.1 4.1 8 6.5 8C8.9 8 10.6 9.1 10.8 11.2"
          stroke={colorHex}
          strokeWidth="1.35"
          strokeLinecap="round"
          fill="none"
        />
      );
  }
}

function synthesizeAssessmentPreview(graph: DependencyGraphResult): BlastRadiusAssessment | null {
  if (graph.bomDependencies.length === 0) {
    return null;
  }

  const byPart = new Map<
    string,
    { supplierKey: string; epics: Set<string>; pages: Set<string>; dailyUnits: number; dailyRev: number; maxLead: number }
  >();
  const byEpic = new Map<
    string,
    { parts: Set<string>; maxDailyUnits: number; maxDailyRev: number }
  >();

  for (const dep of graph.bomDependencies) {
    const p = byPart.get(dep.partNumber) ?? {
      supplierKey: dep.supplierKey,
      epics: new Set<string>(),
      pages: new Set<string>(),
      dailyUnits: 0,
      dailyRev: 0,
      maxLead: dep.leadTimeDays,
    };
    p.epics.add(dep.epicKey);
    p.pages.add(dep.confluencePageId);
    p.dailyUnits += dep.dailyUnitRate;
    p.dailyRev += dep.dailyUnitRate * dep.unitMarginUsd;
    p.maxLead = Math.max(p.maxLead, dep.leadTimeDays);
    byPart.set(dep.partNumber, p);

    const e = byEpic.get(dep.epicKey) ?? {
      parts: new Set<string>(),
      maxDailyUnits: 0,
      maxDailyRev: 0,
    };
    e.parts.add(dep.partNumber);
    e.maxDailyUnits = Math.max(e.maxDailyUnits, dep.dailyUnitRate);
    e.maxDailyRev = Math.max(e.maxDailyRev, dep.dailyUnitRate * dep.unitMarginUsd);
    byEpic.set(dep.epicKey, e);
  }

  const classify = (rev: number): Severity =>
    rev >= 250_000 ? 'CRITICAL' : rev >= 100_000 ? 'HIGH' : rev >= 25_000 ? 'MEDIUM' : 'LOW';

  const partImpacts: PartBlastImpact[] = [...byPart.entries()].map(([partNumber, p]) => {
    const unitsAtRisk = p.dailyUnits * graph.delayDays;
    const revenueAtRiskUsd = p.dailyRev * graph.delayDays;
    return {
      partNumber,
      supplierKey: p.supplierKey,
      effectiveDelayDays: graph.delayDays,
      impactedEpicKeys: [...p.epics],
      confluencePageIds: [...p.pages],
      dailyUnitsAtRisk: p.dailyUnits,
      unitsAtRisk,
      revenueAtRiskUsd,
      maxLeadTimeDays: p.maxLead,
      severity: classify(revenueAtRiskUsd),
      riskScore: {
        financialScore: Math.min(100, Math.round((revenueAtRiskUsd / 250_000) * 100)),
        delayScore: Math.min(100, Math.round((graph.delayDays / 14) * 100)),
        fanOutScore: Math.min(100, Math.round((p.epics.size / 5) * 100)),
        leadTimeRiskScore: Math.min(100, Math.round((p.maxLead / 30) * 100)),
        compositeScore: 60,
      },
    };
  });

  const epicImpacts: EpicBlastImpact[] = [...byEpic.entries()].map(([epicKey, e]) => {
    const unitsAtRisk = e.maxDailyUnits * graph.delayDays;
    const revenueAtRiskUsd = e.maxDailyRev * graph.delayDays;
    return {
      epicKey,
      blockingPartNumbers: [...e.parts],
      criticalPathDelayDays: graph.delayDays,
      unitsAtRisk,
      revenueAtRiskUsd,
      severity: classify(revenueAtRiskUsd),
    };
  });

  const totalUnitsAtRisk = epicImpacts.reduce((s, e) => s + e.unitsAtRisk, 0);
  const totalRevenueAtRiskUsd = epicImpacts.reduce((s, e) => s + e.revenueAtRiskUsd, 0);

  return {
    incidentKey: graph.incidentKey,
    incidentSummary: graph.incidentSummary,
    incidentStatus: graph.incidentStatus,
    baseDelayDays: graph.delayDays,
    effectiveDelayDays: graph.delayDays,
    totalImpactedParts: partImpacts.length,
    totalImpactedEpics: epicImpacts.length,
    totalUnitsAtRisk,
    totalRevenueAtRiskUsd,
    overallSeverity: classify(totalRevenueAtRiskUsd),
    overallRiskScore: {
      financialScore: Math.min(100, Math.round((totalRevenueAtRiskUsd / 250_000) * 100)),
      delayScore: Math.min(100, Math.round((graph.delayDays / 14) * 100)),
      fanOutScore: Math.min(100, Math.round((epicImpacts.length / 5) * 100)),
      leadTimeRiskScore: 50,
      compositeScore: 65,
    },
    partImpacts,
    epicImpacts,
    snapshots: [],
    dataSource: graph.dataSource,
    computedAt: graph.fetchedAt,
  };
}

export function BlastRadiusGraph({
  incidents,
  selectedIncidentKey,
  onSelectIncidentKey,
  selectedNode,
  onSelectNode,
  onOpenSimulator,
  onMitigationSuccess,
  onNotify,
}: BlastRadiusGraphProps) {
  const [graph, setGraph] = useState<DependencyGraphResult | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorFailure, setErrorFailure] = useState<ResolverFailure | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ readonly x: number; readonly y: number }>({ x: 0, y: 0 });
  const [panning, setPanning] = useState<boolean>(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragOriginRef = useRef<{
    readonly pointerX: number;
    readonly pointerY: number;
    readonly startPanX: number;
    readonly startPanY: number;
  } | null>(null);

  const activeIncidentKey =
    selectedIncidentKey ?? incidents[0]?.incidentKey ?? null;

  const loadGraph = useCallback(
    async (incidentKey: string, bypassCache: boolean) => {
      setLoading(true);
      setErrorFailure(null);
      const res = await fetchIncidentGraph(incidentKey, bypassCache);
      setLoading(false);

      if (!res.ok) {
        setErrorFailure(res);
        setGraph(null);
        return;
      }

      setGraph(res.data);
      if (bypassCache) {
        onNotify(
          `Refreshed dependency map for ${incidentKey} via ${DATA_SOURCE_LABELS[res.data.dataSource]}.`,
          'info',
        );
      }
    },
    [onNotify],
  );

  useEffect(() => {
    if (!activeIncidentKey) {
      setGraph(null);
      return;
    }
    setPan({ x: 0, y: 0 });
    setZoom(1);
    void loadGraph(activeIncidentKey, false);
  }, [activeIncidentKey, loadGraph]);

  const assessmentPreview = useMemo(
    () => (graph ? synthesizeAssessmentPreview(graph) : null),
    [graph],
  );

  const layout = useMemo(() => {
    if (!graph) {
      return null;
    }
    return computeLayeredGraphLayout({ graph, assessment: assessmentPreview });
  }, [graph, assessmentPreview]);

  const subgraph = useMemo(() => {
    if (!graph) {
      return {
        active: false,
        highlightedNodeIds: new Set<string>(),
        highlightedEdgeIds: new Set<string>(),
      };
    }
    return traceConnectedSubgraph(selectedNode?.id ?? null, graph.nodes, graph.edges);
  }, [graph, selectedNode]);

  const handleFitViewport = useCallback(() => {
    if (!layout || !stageRef.current) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const fitScale = clampZoom(
      Math.min((rect.width - 24) / layout.width, (rect.height - 24) / layout.height),
    );
    setZoom(fitScale);
    setPan({
      x: Math.round((rect.width - layout.width * fitScale) / 2),
      y: Math.round((rect.height - layout.height * fitScale) / 2),
    });
  }, [layout]);

  const handleStageMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    const target = e.target as Element | null;
    if (target?.closest('[data-graph-node="true"]')) {
      return;
    }
    dragOriginRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
    };
    setPanning(true);
  };

  const handleStageMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) {
      return;
    }
    setPan({
      x: origin.startPanX + (e.clientX - origin.pointerX),
      y: origin.startPanY + (e.clientY - origin.pointerY),
    });
  };

  const stopPanning = () => {
    dragOriginRef.current = null;
    setPanning(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      setZoom((prev) => clampZoom(prev + delta));
    }
  };

  const isCriticalActive =
    selectedNode?.type === 'INCIDENT' ||
    assessmentPreview?.overallSeverity === 'CRITICAL';

  return (
    <section className="sp-graph-card" aria-label="Blast-Radius architectural map">
      {/* Top White Control Strip */}
      <div className="sp-graph-toolbar">
        <div className="sp-ticket-pills" role="group" aria-label="Select disruption ticket">
          {incidents.length === 0 ? (
            <span className="sp-summary-sub">No disruptions loaded</span>
          ) : (
            incidents.map((row) => {
              const isSelected = row.incidentKey === activeIncidentKey;
              return (
                <button
                  key={row.incidentKey}
                  type="button"
                  className={`sp-ticket-pill sp-tabular ${
                    isSelected ? 'sp-ticket-pill-active' : ''
                  }`}
                  onClick={() => onSelectIncidentKey(row.incidentKey)}
                >
                  <span
                    className={`sp-dot-static sp-dot-${row.highestSeverity}`}
                    aria-hidden="true"
                  />
                  <span className="sp-mono">{row.incidentKey}</span>
                  <span className="sp-ticket-pill-sep">·</span>
                  <span>{formatCompactUsd(row.totalRevenueAtRiskUsd)}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="sp-graph-toolbar-actions">
          {graph ? (
            <span className="sp-source-pill sp-tabular">
              {DATA_SOURCE_LABELS[graph.dataSource]} · {graph.latencyMs} ms
            </span>
          ) : null}

          {activeIncidentKey ? (
            <button
              type="button"
              className="sp-btn sp-btn-sm"
              disabled={loading}
              onClick={() => void loadGraph(activeIncidentKey, true)}
            >
              {loading ? 'Refreshing...' : 'Refresh Live'}
            </button>
          ) : null}

          {activeIncidentKey ? (
            <button
              type="button"
              className="sp-btn sp-btn-sm sp-btn-primary"
              onClick={() => {
                const partHint =
                  selectedNode?.type === 'PART'
                    ? selectedNode.key
                    : graph?.bomDependencies[0]?.partNumber;
                onOpenSimulator(activeIncidentKey, partHint);
              }}
            >
              Simulate Savings →
            </button>
          ) : null}
        </div>
      </div>

      {/* Helpful 1-Line Reading Legend */}
      <div className="sp-graph-legend-strip">
        <span className="sp-graph-legend-copy">
          Follow left to right to see how one supplier delay cascades into missing parts, Confluence
          specs, and stalled factory epics. Click any card to inspect details &amp; launch recovery.
        </span>

        <div className="sp-graph-legend-chips" aria-hidden="true">
          {(
            ['INCIDENT', 'SUPPLIER', 'PART', 'BOM_DOC', 'EPIC'] as ReadonlyArray<GraphNodeType>
          ).map((nodeType) => (
            <span key={nodeType} className="sp-legend-dot-item">
              <i style={{ backgroundColor: NODE_CATEGORY_META[nodeType].colorHex }} />
              {NODE_CATEGORY_META[nodeType].shortLegend}
            </span>
          ))}
        </div>
      </div>

      {errorFailure ? (
        <div className="sp-banner" style={{ margin: '12px 16px 0' }} role="alert">
          <div className="sp-banner-body">
            <span className="sp-banner-title">
              [{errorFailure.error.code}] {errorFailure.error.message}
            </span>
            <span className="sp-banner-meta sp-mono">
              Correlation ID: {errorFailure.meta.correlationId}
            </span>
          </div>
          {activeIncidentKey ? (
            <button
              type="button"
              className="sp-btn sp-btn-sm"
              onClick={() => void loadGraph(activeIncidentKey, true)}
            >
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Architectural Dot-Grid Stage */}
      <div ref={stageRef} className="sp-graph-stage" onWheel={handleWheel}>
        <div className="sp-graph-hud" aria-label="Diagram zoom controls">
          <button
            type="button"
            className="sp-graph-hud-btn"
            aria-label="Zoom out"
            onClick={() => setZoom((z) => clampZoom(z - 0.15))}
          >
            −
          </button>
          <button
            type="button"
            className="sp-graph-hud-btn sp-tabular"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="sp-graph-hud-btn"
            aria-label="Zoom in"
            onClick={() => setZoom((z) => clampZoom(z + 0.15))}
          >
            +
          </button>
          <button type="button" className="sp-graph-hud-btn" onClick={handleFitViewport}>
            Fit
          </button>
        </div>

        {loading && !layout ? (
          <div style={{ padding: '48px 28px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div className="sp-skeleton" style={{ width: '35%', height: '20px' }} />
            <div className="sp-skeleton" style={{ width: '100%', height: '320px' }} />
          </div>
        ) : !layout || !activeIncidentKey ? (
          <div className="sp-empty-card" style={{ border: 'none', boxShadow: 'none', background: 'transparent', marginTop: '72px' }}>
            <h3 className="sp-empty-title">No blast-radius map loaded</h3>
            <p className="sp-empty-desc">
              Select a disruption or seed the VoltDrive demo dataset in Active Risks to inspect
              upstream and downstream causal dependencies.
            </p>
          </div>
        ) : (
          <svg
            className={`sp-graph-svg ${panning ? 'sp-graph-panning' : ''}`}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            role="img"
            aria-label={`Blast-radius dependency map for ${activeIncidentKey}`}
            onMouseDown={handleStageMouseDown}
            onMouseMove={handleStageMouseMove}
            onMouseUp={stopPanning}
            onMouseLeave={stopPanning}
            onClick={(e) => {
              const target = e.target as Element | null;
              if (!target?.closest('[data-graph-node="true"]')) {
                onSelectNode(null);
              }
            }}
          >
            <defs>
              <pattern
                id="sp-arch-dots"
                width="20"
                height="20"
                patternUnits="userSpaceOnUse"
              >
                <circle cx="2" cy="2" r="1.05" fill="var(--sp-grid-dot)" />
              </pattern>

              <marker
                id="sp-arrow-slate"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#94A3B8" />
              </marker>
              <marker
                id="sp-arrow-cobalt"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#2563EB" />
              </marker>
              <marker
                id="sp-arrow-crimson"
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#DC2626" />
              </marker>
            </defs>

            <rect
              x="0"
              y="0"
              width={layout.width}
              height={layout.height}
              fill="url(#sp-arch-dots)"
            />

            <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
              {/* Numbered Architectural Column Header Pills */}
              {layout.columns.map((col) => {
                const pill = COLUMN_PILLS[col.index] ?? { num: col.index + 1, label: col.title };
                return (
                  <g key={col.index} transform={`translate(${col.x}, 14)`}>
                    <rect
                      x="0"
                      y="0"
                      width="232"
                      height="24"
                      rx="6"
                      fill="var(--sp-surface)"
                      stroke="var(--sp-border)"
                      strokeWidth="1"
                    />
                    <text
                      x="10"
                      y="15.5"
                      fill="var(--sp-text-subtle)"
                      fontSize="10.5"
                      fontWeight="600"
                    >
                      {pill.num}. {pill.label} ({col.count})
                    </text>
                  </g>
                );
              })}

              {/* Smooth Slate Connectors + Subtle Pill Edge Labels */}
              {layout.edges.map((posEdge) => {
                const isEdgeActive = subgraph.highlightedEdgeIds.has(posEdge.edge.id);
                const dimmed = subgraph.active && !isEdgeActive;
                const activeColor = isCriticalActive ? '#DC2626' : '#2563EB';
                const strokeColor =
                  subgraph.active && isEdgeActive ? activeColor : '#94A3B8';
                const markerId =
                  subgraph.active && isEdgeActive
                    ? isCriticalActive
                      ? 'url(#sp-arrow-crimson)'
                      : 'url(#sp-arrow-cobalt)'
                    : 'url(#sp-arrow-slate)';

                return (
                  <g key={posEdge.edge.id} style={{ opacity: dimmed ? 0.28 : 1 }}>
                    <path
                      d={posEdge.pathD}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={subgraph.active && isEdgeActive ? 2.5 : 2}
                      markerEnd={markerId}
                    />
                    <g transform={`translate(${posEdge.labelX - 38}, ${posEdge.labelY - 9})`}>
                      <rect
                        x="0"
                        y="0"
                        width="76"
                        height="18"
                        rx="9"
                        fill="var(--sp-surface)"
                        stroke={subgraph.active && isEdgeActive ? activeColor : 'var(--sp-border)'}
                        strokeWidth="1"
                      />
                      <text
                        x="38"
                        y="12"
                        textAnchor="middle"
                        fontSize="9"
                        fontWeight="600"
                        fill={
                          subgraph.active && isEdgeActive
                            ? activeColor
                            : 'var(--sp-text-subtlest)'
                        }
                      >
                        {posEdge.relationLabel}
                      </text>
                    </g>
                  </g>
                );
              })}

              {/* Rich Flat-Elevated SVG Node Cards */}
              {layout.nodes.map((posNode) => {
                const isSelected = selectedNode?.id === posNode.node.id;
                const isConnected = subgraph.highlightedNodeIds.has(posNode.node.id);
                const isDimmed = subgraph.active && !isConnected;
                const catMeta = NODE_CATEGORY_META[posNode.node.type];
                const hasMetricFooter =
                  posNode.revenueAtRiskUsd !== undefined || posNode.unitsAtRisk !== undefined;

                const borderStroke = isSelected
                  ? 'var(--sp-accent)'
                  : subgraph.active && isConnected
                    ? isCriticalActive
                      ? '#DC2626'
                      : '#2563EB'
                    : 'var(--sp-border)';

                return (
                  <g
                    key={posNode.node.id}
                    data-graph-node="true"
                    className="sp-graph-node-group"
                    transform={`translate(${posNode.x}, ${posNode.y})`}
                    style={{ opacity: isDimmed ? 0.28 : 1 }}
                    tabIndex={0}
                    role="button"
                    aria-pressed={isSelected}
                    aria-label={`${catMeta.shortLegend} ${posNode.node.key}: ${posNode.node.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectNode(isSelected ? null : posNode.node);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectNode(isSelected ? null : posNode.node);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        onSelectNode(null);
                      }
                    }}
                  >
                    {/* Crisp flat elevation shadow without neon blur */}
                    <rect
                      x="0"
                      y="2.5"
                      width={posNode.width}
                      height={posNode.height}
                      rx="8"
                      fill="rgba(15, 23, 42, 0.08)"
                    />

                    {/* Main Card Body */}
                    <rect
                      x="0"
                      y="0"
                      width={posNode.width}
                      height={posNode.height}
                      rx="8"
                      fill={isSelected ? 'var(--sp-selected-bg)' : 'var(--sp-surface)'}
                      stroke={borderStroke}
                      strokeWidth={isSelected ? 2 : 1}
                    />

                    {/* Solid 4px Top Category Strip */}
                    <path
                      d={`M 8 0 H ${posNode.width - 8} Q ${posNode.width} 0 ${posNode.width} 4 L ${posNode.width} 4 H 0 L 0 4 Q 0 0 8 0 Z`}
                      fill={catMeta.colorHex}
                    />

                    {/* Category Icon + Label + Severity */}
                    <g transform="translate(11, 11)">
                      {renderNodeSvgIcon(posNode.node.type, catMeta.colorHex)}
                    </g>
                    <text
                      x="29"
                      y="21"
                      fontSize="9.5"
                      fontWeight="700"
                      letterSpacing="0.04em"
                      fill="var(--sp-text-subtlest)"
                    >
                      {catMeta.label}
                    </text>

                    {posNode.severity ? (
                      <text
                        x={posNode.width - 11}
                        y="21"
                        textAnchor="end"
                        fontSize="9.5"
                        fontWeight="700"
                        fill={
                          posNode.severity === 'CRITICAL'
                            ? '#DC2626'
                            : posNode.severity === 'HIGH'
                              ? '#D97706'
                              : '#2563EB'
                        }
                      >
                        {posNode.severity}
                      </text>
                    ) : null}

                    {/* Bold Key & Human Subtitle */}
                    <text
                      x="11"
                      y="40"
                      fontSize="13"
                      fontWeight="700"
                      fill="var(--sp-text)"
                      className="sp-mono"
                    >
                      {truncateText(posNode.node.key, 23)}
                    </text>

                    <text x="11" y="57" fontSize="11" fill="var(--sp-text-subtle)">
                      {truncateText(posNode.node.label, 31)}
                    </text>

                    {/* Soft-tinted bottom metric footer on Part & Epic nodes */}
                    {hasMetricFooter ? (
                      <g>
                        <path
                          d={`M 1 68 H ${posNode.width - 1} V ${posNode.height - 8} Q ${
                            posNode.width - 1
                          } ${posNode.height - 1} ${posNode.width - 8} ${
                            posNode.height - 1
                          } H 8 Q 1 ${posNode.height - 1} 1 ${posNode.height - 8} Z`}
                          fill="var(--sp-bg-subtle)"
                        />
                        <line
                          x1="1"
                          y1="68"
                          x2={posNode.width - 1}
                          y2="68"
                          stroke="var(--sp-border-subtle)"
                          strokeWidth="1"
                        />
                        <text
                          x="11"
                          y="85.5"
                          fontSize="11"
                          fontWeight="700"
                          fill="var(--sp-text)"
                          className="sp-tabular"
                        >
                          {posNode.revenueAtRiskUsd !== undefined
                            ? formatCompactUsd(posNode.revenueAtRiskUsd)
                            : ''}
                          {posNode.revenueAtRiskUsd !== undefined &&
                          posNode.unitsAtRisk !== undefined
                            ? ' · '
                            : ''}
                          {posNode.unitsAtRisk !== undefined
                            ? `${formatUnits(posNode.unitsAtRisk)} units`
                            : ''}
                        </text>
                      </g>
                    ) : null}
                  </g>
                );
              })}
            </g>
          </svg>
        )}
      </div>

      <footer className="sp-graph-footer">
        <span>Drag canvas to pan · Scroll to zoom · Click any card for recovery controls</span>
        {selectedNode ? (
          <button
            type="button"
            className="sp-btn-link"
            onClick={() => onSelectNode(null)}
          >
            Clear focus ({selectedNode.key})
          </button>
        ) : null}
      </footer>

      <NodeDetailDrawer
        node={selectedNode}
        incidentKey={activeIncidentKey}
        graph={graph}
        assessment={assessmentPreview}
        onClose={() => onSelectNode(null)}
        onSelectNode={onSelectNode}
        onOpenSimulator={onOpenSimulator}
        onMitigationSuccess={onMitigationSuccess}
        onNotify={onNotify}
      />
    </section>
  );
}
