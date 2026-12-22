import type {
  BlastRadiusAssessment,
  DependencyGraphResult,
  GraphEdgeRelation,
  GraphNode,
  IncidentDetailResult,
  MitigationAuditLog,
  Severity,
} from '../types/controlTower';
import { formatCompactUsd, formatUnits, formatUsd } from './dashboardModel';

export interface DrawerKpiItem {
  readonly label: string;
  readonly value: string;
  readonly tone?: 'critical' | 'high' | 'medium' | 'low' | 'neutral';
}

export interface DrawerNeighborLink {
  readonly node: GraphNode;
  readonly relation: GraphEdgeRelation;
  readonly relationLabel: string;
  readonly direction: 'UPSTREAM' | 'DOWNSTREAM';
}

export interface NodeDrawerViewModel {
  readonly node: GraphNode;
  readonly severity?: Severity;
  readonly activePartNumber: string | null;
  readonly kpis: DrawerKpiItem[];
  readonly upstreamNeighbors: DrawerNeighborLink[];
  readonly downstreamNeighbors: DrawerNeighborLink[];
  readonly metadataEntries: Array<{ readonly key: string; readonly value: string }>;
  readonly recentAuditLogs: MitigationAuditLog[];
  readonly relatedDlqCount: number;
}

const EDGE_RELATION_LABELS: Readonly<Record<GraphEdgeRelation, string>> = {
  IMPACTS_PART: 'Impacts Part',
  SUPPLIED_BY: 'Supplied By',
  DOCUMENTED_IN: 'Documented In',
  BLOCKS_EPIC: 'Blocks Epic',
  OWNED_BY: 'Owned By',
};

const SENSITIVE_META_PATTERN = /(email|token|secret|password|cookie|authorization|apikey|phone|ssn)/i;

function severityToTone(sev: Severity | undefined): NonNullable<DrawerKpiItem['tone']> {
  switch (sev) {
    case 'CRITICAL':
      return 'critical';
    case 'HIGH':
      return 'high';
    case 'MEDIUM':
      return 'medium';
    case 'LOW':
      return 'low';
    default:
      return 'neutral';
  }
}

function readMetadataSeverity(node: GraphNode): Severity | undefined {
  const raw = node.metadata.severity;
  if (raw === 'CRITICAL' || raw === 'HIGH' || raw === 'MEDIUM' || raw === 'LOW') {
    return raw;
  }
  return undefined;
}

/**
 * Resolves upstream/downstream graph neighbors, node-specific impact KPIs,
 * PII-filtered metadata chips, and sorted immutable audit logs for the selected node.
 */
export function buildNodeDrawerViewModel(params: {
  readonly node: GraphNode;
  readonly graph: DependencyGraphResult;
  readonly assessment: BlastRadiusAssessment | null;
  readonly detail: IncidentDetailResult | null;
}): NodeDrawerViewModel {
  const { node, graph, assessment, detail } = params;
  const nodeById = new Map(graph.nodes.map((item) => [item.id, item]));

  const upstreamNeighbors: DrawerNeighborLink[] = [];
  const downstreamNeighbors: DrawerNeighborLink[] = [];
  const seenUp = new Set<string>();
  const seenDown = new Set<string>();

  for (const edge of graph.edges) {
    if (edge.toId === node.id) {
      const neighbor = nodeById.get(edge.fromId);
      const dedupeKey = `${edge.fromId}:${edge.relation}`;
      if (neighbor && !seenUp.has(dedupeKey)) {
        seenUp.add(dedupeKey);
        upstreamNeighbors.push({
          node: neighbor,
          relation: edge.relation,
          relationLabel: EDGE_RELATION_LABELS[edge.relation],
          direction: 'UPSTREAM',
        });
      }
    }
    if (edge.fromId === node.id) {
      const neighbor = nodeById.get(edge.toId);
      const dedupeKey = `${edge.toId}:${edge.relation}`;
      if (neighbor && !seenDown.has(dedupeKey)) {
        seenDown.add(dedupeKey);
        downstreamNeighbors.push({
          node: neighbor,
          relation: edge.relation,
          relationLabel: EDGE_RELATION_LABELS[edge.relation],
          direction: 'DOWNSTREAM',
        });
      }
    }
  }

  let activePartNumber: string | null = null;
  if (node.type === 'PART') {
    activePartNumber = node.key;
  } else if (
    typeof node.metadata.partNumber === 'string' &&
    node.metadata.partNumber.trim().length > 0
  ) {
    activePartNumber = node.metadata.partNumber.trim();
  } else {
    const connectedPart =
      upstreamNeighbors.find((n) => n.node.type === 'PART') ??
      downstreamNeighbors.find((n) => n.node.type === 'PART');
    if (connectedPart) {
      activePartNumber = connectedPart.node.key;
    } else {
      activePartNumber = assessment?.partImpacts[0]?.partNumber ?? null;
    }
  }

  const relatedDlqCount = detail?.summary.openDlqCount ?? detail?.dlqJobs.length ?? 0;

  let resolvedSeverity: Severity | undefined = readMetadataSeverity(node);
  const kpis: DrawerKpiItem[] = [];

  if (node.type === 'INCIDENT') {
    resolvedSeverity = assessment?.overallSeverity ?? detail?.summary.highestSeverity ?? resolvedSeverity;
    const units = assessment?.totalUnitsAtRisk ?? detail?.summary.totalUnitsAtRisk ?? 0;
    const rev = assessment?.totalRevenueAtRiskUsd ?? detail?.summary.totalRevenueAtRiskUsd ?? 0;
    const delay = assessment?.effectiveDelayDays ?? graph.delayDays;
    const score = assessment?.overallRiskScore.compositeScore;

    kpis.push(
      {
        label: 'Overall Severity',
        value: resolvedSeverity ?? 'LOW',
        tone: severityToTone(resolvedSeverity),
      },
      { label: 'Effective Delay', value: `${delay}d` },
      { label: 'Units at Risk', value: formatUnits(units) },
      { label: 'Revenue at Risk', value: formatUsd(rev), tone: severityToTone(resolvedSeverity) },
      ...(score !== undefined ? [{ label: 'Composite Risk Score', value: `${score} / 100` }] : []),
      {
        label: 'Active DLQ Alerts',
        value: String(relatedDlqCount),
        tone: relatedDlqCount > 0 ? 'high' : 'neutral',
      },
    );
  } else if (node.type === 'PART') {
    const partImpact = assessment?.partImpacts.find((p) => p.partNumber === node.key);
    const snapMatch = detail?.snapshots.find((s) => s.value.partNumber === node.key)?.value;
    resolvedSeverity = partImpact?.severity ?? snapMatch?.severity ?? resolvedSeverity;
    const units = partImpact?.unitsAtRisk ?? snapMatch?.unitsAtRisk ?? 0;
    const rev = partImpact?.revenueAtRiskUsd ?? snapMatch?.revenueAtRiskUsd ?? 0;
    const epicCount =
      partImpact?.impactedEpicKeys.length ??
      graph.bomDependencies.filter((d) => d.partNumber === node.key).length;
    const dailyRate =
      partImpact?.dailyUnitsAtRisk ??
      graph.bomDependencies
        .filter((d) => d.partNumber === node.key)
        .reduce((s, d) => s + d.dailyUnitRate, 0);
    const maxLead =
      partImpact?.maxLeadTimeDays ??
      graph.bomDependencies
        .filter((d) => d.partNumber === node.key)
        .reduce((m, d) => Math.max(m, d.leadTimeDays), 0);

    kpis.push(
      {
        label: 'Severity',
        value: resolvedSeverity ?? 'LOW',
        tone: severityToTone(resolvedSeverity),
      },
      { label: 'Units at Risk', value: formatUnits(units) },
      { label: 'Revenue at Risk', value: formatUsd(rev), tone: severityToTone(resolvedSeverity) },
      { label: 'Impacted Epics', value: String(epicCount) },
      { label: 'Daily Unit Rate', value: `${formatUnits(dailyRate)} / day` },
      { label: 'Max Lead Time', value: `${maxLead}d` },
    );
  } else if (node.type === 'EPIC') {
    const epicImpact = assessment?.epicImpacts.find((e) => e.epicKey === node.key);
    resolvedSeverity = epicImpact?.severity ?? resolvedSeverity;
    const blockingParts =
      epicImpact?.blockingPartNumbers.length ??
      graph.bomDependencies.filter((d) => d.epicKey === node.key).length;

    kpis.push(
      {
        label: 'Severity',
        value: resolvedSeverity ?? 'LOW',
        tone: severityToTone(resolvedSeverity),
      },
      {
        label: 'Critical-Path Delay',
        value: `${epicImpact?.criticalPathDelayDays ?? graph.delayDays}d`,
      },
      { label: 'Units at Risk', value: formatUnits(epicImpact?.unitsAtRisk ?? 0) },
      {
        label: 'Revenue at Risk',
        value: formatUsd(epicImpact?.revenueAtRiskUsd ?? 0),
        tone: severityToTone(resolvedSeverity),
      },
      { label: 'Blocking Parts', value: String(blockingParts) },
    );
  } else if (node.type === 'BOM_DOC') {
    const pageId =
      typeof node.metadata.pageId === 'string'
        ? node.metadata.pageId
        : node.ari.split(':').pop() ?? node.key;
    const linkedPartCount = upstreamNeighbors.filter((n) => n.node.type === 'PART').length;
    const affectedEpicCount = downstreamNeighbors.filter((n) => n.node.type === 'EPIC').length;

    kpis.push(
      { label: 'Confluence Page ID', value: pageId },
      { label: 'Linked BOM Parts', value: String(linkedPartCount) },
      { label: 'Affected Epics', value: String(affectedEpicCount) },
      { label: 'Exposure Context', value: formatCompactUsd(assessment?.totalRevenueAtRiskUsd ?? 0) },
    );
  } else {
    const linkedParts = graph.bomDependencies.filter(
      (d) =>
        (node.type === 'SUPPLIER' && d.supplierKey === node.key) ||
        node.type === 'OWNER',
    );
    const uniquePartKeys = new Set(linkedParts.map((d) => d.partNumber));
    const uniqueEpicKeys = new Set(linkedParts.map((d) => d.epicKey));

    kpis.push(
      { label: 'Linked Parts', value: String(uniquePartKeys.size || assessment?.totalImpactedParts || 0) },
      { label: 'Impacted Epics', value: String(uniqueEpicKeys.size || assessment?.totalImpactedEpics || 0) },
      {
        label: 'Exposure Summary',
        value: formatCompactUsd(assessment?.totalRevenueAtRiskUsd ?? 0),
        tone: severityToTone(assessment?.overallSeverity),
      },
    );
  }

  const metadataEntries = Object.entries(node.metadata)
    .filter(([k]) => !SENSITIVE_META_PATTERN.test(k))
    .map(([key, value]) => ({ key, value: String(value) }));

  const recentAuditLogs = (detail?.auditLogs ?? [])
    .map((rec) => rec.value)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 8);

  return {
    node,
    ...(resolvedSeverity !== undefined ? { severity: resolvedSeverity } : {}),
    activePartNumber,
    kpis,
    upstreamNeighbors,
    downstreamNeighbors,
    metadataEntries,
    recentAuditLogs,
    relatedDlqCount,
  };
}

const SPACE_KEY_PATTERN = /^[A-Za-z0-9_~-]{1,40}$/;

/**
 * Validates Confluence War-Room form inputs before dispatching write mutation.
 */
export function validateWarRoomForm(input: {
  readonly spaceKey: string;
  readonly title: string;
}): {
  readonly valid: boolean;
  readonly spaceKey: string;
  readonly title?: string;
  readonly error?: string;
} {
  const spaceKey = input.spaceKey.trim();
  const title = input.title.trim();

  if (!SPACE_KEY_PATTERN.test(spaceKey)) {
    return {
      valid: false,
      spaceKey,
      error:
        'Space Key must be 1-40 characters using letters, digits, underscores, hyphens, or tildes.',
    };
  }

  if (title.length > 0 && (title.length < 3 || title.length > 200)) {
    return {
      valid: false,
      spaceKey,
      title,
      error: 'Custom War-Room title must be between 3 and 200 characters when supplied.',
    };
  }

  return {
    valid: true,
    spaceKey,
    ...(title.length > 0 ? { title } : {}),
  };
}

/**
 * Strict open-redirect & XSS URL guard allowing ONLY relative Jira/Confluence routes
 * (`/browse/...`, `/wiki/...`) or verified HTTPS `*.atlassian.net` URLs.
 */
export function isSafeAtlassianUrl(url: string): boolean {
  if (typeof url !== 'string') {
    return false;
  }
  const trimmed = url.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) {
    return false;
  }
  if (trimmed.startsWith('//')) {
    return false;
  }
  if (trimmed.startsWith('/browse/') || trimmed.startsWith('/wiki/')) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host.endsWith('.atlassian.net') && host.length > '.atlassian.net'.length;
  } catch {
    return false;
  }
}
