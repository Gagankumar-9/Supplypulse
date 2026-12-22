import type {
  BlastRadiusAssessment,
  DependencyGraphResult,
  GraphEdge,
  GraphEdgeRelation,
  GraphNode,
  GraphNodeType,
  Severity,
} from '../types/controlTower';

export const NODE_WIDTH = 232;
export const NODE_HEIGHT = 96;
export const COLUMN_GAP = 112;
export const ROW_GAP = 30;
export const CANVAS_PADDING = 40;

const COLUMN_TITLES: ReadonlyArray<string> = [
  'Disruption & Supplier',
  'BOM Components',
  'Confluence Specs',
  'Factory Epics & Owners',
];

const EDGE_LABELS: Readonly<Record<GraphEdgeRelation, string>> = {
  IMPACTS_PART: 'Impacts Part',
  SUPPLIED_BY: 'Supplied By',
  DOCUMENTED_IN: 'BOM Spec',
  BLOCKS_EPIC: 'Blocks Epic',
  OWNED_BY: 'Owned By',
};

export interface NodeNeonStyle {
  readonly stroke: string;
  readonly glowFilterId: string;
  readonly badgeBg: string;
  readonly badgeText: string;
  readonly accentHex: string;
}

export interface PositionedGraphNode {
  readonly node: GraphNode;
  readonly columnIndex: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly severity?: Severity;
  readonly unitsAtRisk?: number;
  readonly revenueAtRiskUsd?: number;
  readonly neon: NodeNeonStyle;
}

export interface PositionedGraphEdge {
  readonly edge: GraphEdge;
  readonly pathD: string;
  readonly labelX: number;
  readonly labelY: number;
  readonly relationLabel: string;
  readonly strokeHex: string;
}

export interface GraphLayoutColumn {
  readonly index: number;
  readonly title: string;
  readonly x: number;
  readonly count: number;
}

export interface GraphLayoutResult {
  readonly width: number;
  readonly height: number;
  readonly columns: GraphLayoutColumn[];
  readonly nodes: PositionedGraphNode[];
  readonly edges: PositionedGraphEdge[];
}

export function getNodeColumnIndex(type: GraphNodeType): number {
  switch (type) {
    case 'INCIDENT':
    case 'SUPPLIER':
      return 0;
    case 'PART':
      return 1;
    case 'BOM_DOC':
      return 2;
    case 'EPIC':
    case 'OWNER':
      return 3;
  }
}

function getColumnTypePriority(type: GraphNodeType): number {
  switch (type) {
    case 'INCIDENT':
      return 0;
    case 'SUPPLIER':
      return 1;
    case 'PART':
      return 2;
    case 'BOM_DOC':
      return 3;
    case 'EPIC':
      return 4;
    case 'OWNER':
      return 5;
  }
}

/**
 * Deterministic luminous neon styling mapped by node type and disruption severity.
 */
export function getNodeNeonStyle(
  type: GraphNodeType,
  severity?: Severity,
): NodeNeonStyle {
  if (type === 'BOM_DOC') {
    return {
      stroke: '#A855F7',
      glowFilterId: 'sp-glow-violet',
      badgeBg: 'rgba(168, 85, 247, 0.16)',
      badgeText: '#D8B4FE',
      accentHex: '#A855F7',
    };
  }
  if (type === 'OWNER') {
    return {
      stroke: '#38BDF8',
      glowFilterId: 'sp-glow-sky',
      badgeBg: 'rgba(56, 189, 248, 0.16)',
      badgeText: '#BAE6FD',
      accentHex: '#38BDF8',
    };
  }
  if (severity === 'CRITICAL' || (type === 'INCIDENT' && severity !== 'HIGH')) {
    return {
      stroke: '#FF3B6B',
      glowFilterId: 'sp-glow-critical',
      badgeBg: 'rgba(255, 59, 107, 0.18)',
      badgeText: '#FDA4AF',
      accentHex: '#FF3B6B',
    };
  }
  if (severity === 'HIGH' || type === 'SUPPLIER') {
    return {
      stroke: '#FFB020',
      glowFilterId: 'sp-glow-high',
      badgeBg: 'rgba(255, 176, 32, 0.18)',
      badgeText: '#FDE68A',
      accentHex: '#FFB020',
    };
  }
  if (type === 'PART') {
    return {
      stroke: '#00E5FF',
      glowFilterId: 'sp-glow-cyan',
      badgeBg: 'rgba(0, 229, 255, 0.16)',
      badgeText: '#A5F3FC',
      accentHex: '#00E5FF',
    };
  }
  return {
    stroke: '#00F5A0',
    glowFilterId: 'sp-glow-emerald',
    badgeBg: 'rgba(0, 245, 160, 0.16)',
    badgeText: '#A7F3D0',
    accentHex: '#00F5A0',
  };
}

function readNodeMetadataSeverity(node: GraphNode): Severity | undefined {
  const raw = node.metadata.severity;
  if (raw === 'CRITICAL' || raw === 'HIGH' || raw === 'MEDIUM' || raw === 'LOW') {
    return raw;
  }
  return undefined;
}

/**
 * Pure deterministic 4-column layered DAG layout guaranteeing zero overlapping
 * bounding boxes and smooth horizontal cubic Bézier causal flow paths.
 */
export function computeLayeredGraphLayout(params: {
  readonly graph: DependencyGraphResult;
  readonly assessment?: BlastRadiusAssessment | null;
}): GraphLayoutResult {
  const { graph, assessment } = params;

  const partImpactByKey = new Map(
    (assessment?.partImpacts ?? []).map((p) => [p.partNumber, p]),
  );
  const epicImpactByKey = new Map(
    (assessment?.epicImpacts ?? []).map((e) => [e.epicKey, e]),
  );

  interface DraftColItem {
    readonly node: GraphNode;
    readonly columnIndex: number;
    readonly severity?: Severity;
    readonly unitsAtRisk?: number;
    readonly revenueAtRiskUsd?: number;
    readonly neon: NodeNeonStyle;
  }

  const buckets: DraftColItem[][] = [[], [], [], []];

  for (const node of graph.nodes) {
    const columnIndex = getNodeColumnIndex(node.type);
    let severity: Severity | undefined = readNodeMetadataSeverity(node);
    let unitsAtRisk: number | undefined;
    let revenueAtRiskUsd: number | undefined;

    if (node.type === 'INCIDENT' && assessment && assessment.incidentKey === node.key) {
      severity = assessment.overallSeverity;
      unitsAtRisk = assessment.totalUnitsAtRisk;
      revenueAtRiskUsd = assessment.totalRevenueAtRiskUsd;
    } else if (node.type === 'PART') {
      const partImpact = partImpactByKey.get(node.key);
      if (partImpact) {
        severity = partImpact.severity;
        unitsAtRisk = partImpact.unitsAtRisk;
        revenueAtRiskUsd = partImpact.revenueAtRiskUsd;
      }
    } else if (node.type === 'EPIC') {
      const epicImpact = epicImpactByKey.get(node.key);
      if (epicImpact) {
        severity = epicImpact.severity;
        unitsAtRisk = epicImpact.unitsAtRisk;
        revenueAtRiskUsd = epicImpact.revenueAtRiskUsd;
      }
    }

    const colBucket = buckets[columnIndex];
    if (colBucket) {
      colBucket.push({
        node,
        columnIndex,
        ...(severity !== undefined ? { severity } : {}),
        ...(unitsAtRisk !== undefined ? { unitsAtRisk } : {}),
        ...(revenueAtRiskUsd !== undefined ? { revenueAtRiskUsd } : {}),
        neon: getNodeNeonStyle(node.type, severity),
      });
    }
  }

  for (const col of buckets) {
    col.sort((a, b) => {
      const typeDiff =
        getColumnTypePriority(a.node.type) - getColumnTypePriority(b.node.type);
      if (typeDiff !== 0) {
        return typeDiff;
      }
      const revDiff = (b.revenueAtRiskUsd ?? -1) - (a.revenueAtRiskUsd ?? -1);
      if (revDiff !== 0) {
        return revDiff;
      }
      const keyDiff = a.node.key.localeCompare(b.node.key);
      if (keyDiff !== 0) {
        return keyDiff;
      }
      return a.node.id.localeCompare(b.node.id);
    });
  }

  const maxRows = Math.max(1, ...buckets.map((b) => b.length));
  const innerHeight =
    maxRows * NODE_HEIGHT + Math.max(0, maxRows - 1) * ROW_GAP;
  const headerOffset = 34;
  const totalHeight = Math.round(CANVAS_PADDING * 2 + headerOffset + innerHeight);
  const totalWidth = Math.round(
    CANVAS_PADDING * 2 +
      COLUMN_TITLES.length * NODE_WIDTH +
      (COLUMN_TITLES.length - 1) * COLUMN_GAP,
  );

  const columns: GraphLayoutColumn[] = [];
  const positionedNodes: PositionedGraphNode[] = [];
  const nodeById = new Map<string, PositionedGraphNode>();

  for (let colIdx = 0; colIdx < COLUMN_TITLES.length; colIdx += 1) {
    const colItems = buckets[colIdx] ?? [];
    const colX = CANVAS_PADDING + colIdx * (NODE_WIDTH + COLUMN_GAP);
    columns.push({
      index: colIdx,
      title: COLUMN_TITLES[colIdx] ?? `Tier ${colIdx + 1}`,
      x: colX,
      count: colItems.length,
    });

    if (colItems.length === 0) {
      continue;
    }

    const colHeight =
      colItems.length * NODE_HEIGHT + Math.max(0, colItems.length - 1) * ROW_GAP;
    const startY = Math.round(
      CANVAS_PADDING + headerOffset + (innerHeight - colHeight) / 2,
    );

    colItems.forEach((item, rowIdx) => {
      const y = startY + rowIdx * (NODE_HEIGHT + ROW_GAP);
      const positioned: PositionedGraphNode = {
        node: item.node,
        columnIndex: colIdx,
        x: colX,
        y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        ...(item.severity !== undefined ? { severity: item.severity } : {}),
        ...(item.unitsAtRisk !== undefined ? { unitsAtRisk: item.unitsAtRisk } : {}),
        ...(item.revenueAtRiskUsd !== undefined
          ? { revenueAtRiskUsd: item.revenueAtRiskUsd }
          : {}),
        neon: item.neon,
      };
      positionedNodes.push(positioned);
      nodeById.set(item.node.id, positioned);
    });
  }

  const positionedEdges: PositionedGraphEdge[] = [];
  for (const edge of graph.edges) {
    const fromPos = nodeById.get(edge.fromId);
    const toPos = nodeById.get(edge.toId);
    if (!fromPos || !toPos) {
      continue;
    }

    let pathD: string;
    let labelX: number;
    let labelY: number;

    if (toPos.columnIndex > fromPos.columnIndex) {
      const x1 = fromPos.x + fromPos.width;
      const y1 = Math.round(fromPos.y + fromPos.height / 2);
      const x2 = toPos.x;
      const y2 = Math.round(toPos.y + toPos.height / 2);
      const dx = Math.round(Math.max(48, Math.abs(x2 - x1) * 0.48));
      pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      labelX = Math.round((x1 + x2) / 2);
      labelY = Math.round((y1 + y2) / 2) - 8;
    } else if (toPos.columnIndex === fromPos.columnIndex) {
      const x1 = fromPos.x + fromPos.width;
      const y1 = Math.round(fromPos.y + fromPos.height / 2);
      const x2 = toPos.x + toPos.width;
      const y2 = Math.round(toPos.y + toPos.height / 2);
      const arcOffset = 56;
      pathD = `M ${x1} ${y1} C ${x1 + arcOffset} ${y1}, ${x2 + arcOffset} ${y2}, ${x2} ${y2}`;
      labelX = Math.round(x1 + arcOffset - 6);
      labelY = Math.round((y1 + y2) / 2);
    } else {
      const x1 = fromPos.x;
      const y1 = Math.round(fromPos.y + fromPos.height / 2);
      const x2 = toPos.x + toPos.width;
      const y2 = Math.round(toPos.y + toPos.height / 2);
      const dx = Math.round(Math.max(48, Math.abs(x1 - x2) * 0.48));
      pathD = `M ${x1} ${y1} C ${x1 - dx} ${y1}, ${x2 + dx} ${y2}, ${x2} ${y2}`;
      labelX = Math.round((x1 + x2) / 2);
      labelY = Math.round((y1 + y2) / 2) - 8;
    }

    positionedEdges.push({
      edge,
      pathD,
      labelX,
      labelY,
      relationLabel: EDGE_LABELS[edge.relation],
      strokeHex: toPos.neon.accentHex,
    });
  }

  return {
    width: totalWidth,
    height: totalHeight,
    columns,
    nodes: positionedNodes,
    edges: positionedEdges,
  };
}

/**
 * Traces both upstream root-cause nodes and downstream blast-impact nodes from
 * `selectedNodeId` using separate cycle-safe BFS passes.
 */
export function traceConnectedSubgraph(
  selectedNodeId: string | null,
  nodes: ReadonlyArray<GraphNode>,
  edges: ReadonlyArray<GraphEdge>,
): {
  readonly active: boolean;
  readonly highlightedNodeIds: Set<string>;
  readonly highlightedEdgeIds: Set<string>;
} {
  const validNodeIds = new Set(nodes.map((n) => n.id));
  if (selectedNodeId === null || !validNodeIds.has(selectedNodeId)) {
    return {
      active: false,
      highlightedNodeIds: validNodeIds,
      highlightedEdgeIds: new Set(edges.map((e) => e.id)),
    };
  }

  const outgoingByNode = new Map<string, GraphEdge[]>();
  const incomingByNode = new Map<string, GraphEdge[]>();

  for (const edge of edges) {
    const out = outgoingByNode.get(edge.fromId);
    if (out) {
      out.push(edge);
    } else {
      outgoingByNode.set(edge.fromId, [edge]);
    }

    const inc = incomingByNode.get(edge.toId);
    if (inc) {
      inc.push(edge);
    } else {
      incomingByNode.set(edge.toId, [edge]);
    }
  }

  const highlightedNodeIds = new Set<string>([selectedNodeId]);
  const highlightedEdgeIds = new Set<string>();

  // 1. Downstream BFS
  const downQueue: string[] = [selectedNodeId];
  const downVisited = new Set<string>([selectedNodeId]);
  while (downQueue.length > 0) {
    const current = downQueue.shift();
    if (current === undefined) break;
    for (const edge of outgoingByNode.get(current) ?? []) {
      highlightedEdgeIds.add(edge.id);
      if (!downVisited.has(edge.toId)) {
        downVisited.add(edge.toId);
        highlightedNodeIds.add(edge.toId);
        downQueue.push(edge.toId);
      }
    }
  }

  // 2. Upstream BFS
  const upQueue: string[] = [selectedNodeId];
  const upVisited = new Set<string>([selectedNodeId]);
  while (upQueue.length > 0) {
    const current = upQueue.shift();
    if (current === undefined) break;
    for (const edge of incomingByNode.get(current) ?? []) {
      highlightedEdgeIds.add(edge.id);
      if (!upVisited.has(edge.fromId)) {
        upVisited.add(edge.fromId);
        highlightedNodeIds.add(edge.fromId);
        upQueue.push(edge.fromId);
      }
    }
  }

  return {
    active: true,
    highlightedNodeIds,
    highlightedEdgeIds,
  };
}
