import type {
  BlastRadiusSnapshot,
  BomDependency,
  CircuitState,
  CommandPaletteItem,
  ControlTowerTab,
  IncidentSummaryRow,
  Severity,
  SystemHealthReport,
  SystemHealthStatus,
} from '../types/controlTower';

const SEVERITY_RANK: Readonly<Record<Severity, number>> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

export function formatUsd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const sign = safe < 0 ? '-' : '';
  return `${sign}$${Math.abs(safe).toLocaleString('en-US')}`;
}

export function formatCompactUsd(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const abs = Math.abs(safe);
  const sign = safe < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  }
  return formatUsd(safe);
}

export function formatUnits(units: number): string {
  const safe = Number.isFinite(units) ? Math.round(units) : 0;
  return safe.toLocaleString('en-US');
}

interface IncidentAccumulator {
  incidentKey: string;
  highestSeverity: Severity;
  maxDelayDays: number;
  totalUnitsAtRisk: number;
  totalRevenueAtRiskUsd: number;
  partNumbers: Set<string>;
  epicKeys: Set<string>;
  supplierKeys: Set<string>;
  latestComputedAt: string;
}

/**
 * Groups part-level BlastRadiusSnapshots into incident-level executive rows
 * enriched with impacted epics and supplier keys from BomDependencies.
 */
export function aggregateSnapshotsToIncidents(
  snapshots: ReadonlyArray<BlastRadiusSnapshot>,
  boms: ReadonlyArray<BomDependency>,
): IncidentSummaryRow[] {
  const bomsByPart = new Map<string, BomDependency[]>();
  for (const bom of boms) {
    const existing = bomsByPart.get(bom.partNumber);
    if (existing) {
      existing.push(bom);
    } else {
      bomsByPart.set(bom.partNumber, [bom]);
    }
  }

  const byIncident = new Map<string, IncidentAccumulator>();

  for (const snap of snapshots) {
    let acc = byIncident.get(snap.incidentKey);
    if (!acc) {
      acc = {
        incidentKey: snap.incidentKey,
        highestSeverity: snap.severity,
        maxDelayDays: snap.delayDays,
        totalUnitsAtRisk: 0,
        totalRevenueAtRiskUsd: 0,
        partNumbers: new Set<string>(),
        epicKeys: new Set<string>(),
        supplierKeys: new Set<string>(),
        latestComputedAt: snap.computedAt,
      };
      byIncident.set(snap.incidentKey, acc);
    }

    if (SEVERITY_RANK[snap.severity] > SEVERITY_RANK[acc.highestSeverity]) {
      acc.highestSeverity = snap.severity;
    }
    if (snap.delayDays > acc.maxDelayDays) {
      acc.maxDelayDays = snap.delayDays;
    }
    acc.totalUnitsAtRisk += snap.unitsAtRisk;
    acc.totalRevenueAtRiskUsd += snap.revenueAtRiskUsd;
    acc.partNumbers.add(snap.partNumber);
    if (snap.computedAt > acc.latestComputedAt) {
      acc.latestComputedAt = snap.computedAt;
    }

    const linkedBoms = bomsByPart.get(snap.partNumber) ?? [];
    for (const dep of linkedBoms) {
      acc.epicKeys.add(dep.epicKey);
      acc.supplierKeys.add(dep.supplierKey);
    }
  }

  const rows: IncidentSummaryRow[] = [...byIncident.values()].map((acc) => ({
    incidentKey: acc.incidentKey,
    highestSeverity: acc.highestSeverity,
    maxDelayDays: acc.maxDelayDays,
    totalUnitsAtRisk: acc.totalUnitsAtRisk,
    totalRevenueAtRiskUsd: acc.totalRevenueAtRiskUsd,
    partNumbers: [...acc.partNumbers].sort(),
    epicKeys: [...acc.epicKeys].sort(),
    supplierKeys: [...acc.supplierKeys].sort(),
    latestComputedAt: acc.latestComputedAt,
  }));

  rows.sort((a, b) => {
    const rankDiff = SEVERITY_RANK[b.highestSeverity] - SEVERITY_RANK[a.highestSeverity];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    if (b.totalRevenueAtRiskUsd !== a.totalRevenueAtRiskUsd) {
      return b.totalRevenueAtRiskUsd - a.totalRevenueAtRiskUsd;
    }
    return a.incidentKey.localeCompare(b.incidentKey);
  });

  return rows;
}

export interface ExecutiveKpis {
  readonly totalRevenueAtRiskUsd: number;
  readonly totalUnitsAtRisk: number;
  readonly maxDelayDays: number;
  readonly activeIncidentCount: number;
  readonly uniquePartCount: number;
  readonly severityCounts: Readonly<Record<Severity, number>>;
  readonly revenueBySeverity: Readonly<Record<Severity, number>>;
  readonly dlqDepth: number;
  readonly circuitBreakerState: CircuitState;
  readonly p95LatencyMs: number;
  readonly cacheHitRatePercent: number;
  readonly overallStatus: SystemHealthStatus;
}

export function computeExecutiveKpis(
  incidents: ReadonlyArray<IncidentSummaryRow>,
  health: SystemHealthReport | null,
): ExecutiveKpis {
  let totalRevenueAtRiskUsd = 0;
  let totalUnitsAtRisk = 0;
  let maxDelayDays = 0;
  const uniqueParts = new Set<string>();

  const severityCounts: Record<Severity, number> = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
  };

  const revenueBySeverity: Record<Severity, number> = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
  };

  for (const row of incidents) {
    totalRevenueAtRiskUsd += row.totalRevenueAtRiskUsd;
    totalUnitsAtRisk += row.totalUnitsAtRisk;
    if (row.maxDelayDays > maxDelayDays) {
      maxDelayDays = row.maxDelayDays;
    }
    severityCounts[row.highestSeverity] += 1;
    revenueBySeverity[row.highestSeverity] += row.totalRevenueAtRiskUsd;
    for (const part of row.partNumbers) {
      uniqueParts.add(part);
    }
  }

  return {
    totalRevenueAtRiskUsd,
    totalUnitsAtRisk,
    maxDelayDays,
    activeIncidentCount: incidents.length,
    uniquePartCount: uniqueParts.size,
    severityCounts,
    revenueBySeverity,
    dlqDepth: health?.dlqSummary.totalDeadLettered ?? 0,
    circuitBreakerState: health?.graphEngine.circuitBreaker.state ?? 'CLOSED',
    p95LatencyMs: health?.telemetry.p95DurationMs ?? 0,
    cacheHitRatePercent: Math.round((health?.graphEngine.cache.hitRate ?? 0) * 100),
    overallStatus: health?.overallStatus ?? 'HEALTHY',
  };
}

export function filterIncidents(
  incidents: ReadonlyArray<IncidentSummaryRow>,
  filter: { readonly severity: Severity | 'ALL'; readonly query: string },
): IncidentSummaryRow[] {
  const q = filter.query.trim().toLowerCase();

  return incidents.filter((row) => {
    if (filter.severity !== 'ALL' && row.highestSeverity !== filter.severity) {
      return false;
    }
    if (q.length === 0) {
      return true;
    }
    const haystack = [
      row.incidentKey,
      row.highestSeverity,
      ...row.partNumbers,
      ...row.epicKeys,
      ...row.supplierKeys,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function buildCommandPaletteItems(
  incidents: ReadonlyArray<IncidentSummaryRow>,
  activeTab: ControlTowerTab,
  isSeeded: boolean,
): CommandPaletteItem[] {
  const items: CommandPaletteItem[] = [];

  for (const row of incidents) {
    items.push({
      id: `incident:${row.incidentKey}`,
      kind: 'INCIDENT',
      title: `${row.incidentKey} — ${formatUsd(row.totalRevenueAtRiskUsd)} at risk`,
      subtitle: `${row.highestSeverity} · ${row.maxDelayDays}d delay · ${row.partNumbers.join(', ')}`,
      keywords: `${row.incidentKey} ${row.highestSeverity} ${row.partNumbers.join(' ')} ${row.epicKeys.join(' ')}`,
      badge: row.highestSeverity,
    });
  }

  const seenParts = new Map<string, string>();
  for (const row of incidents) {
    for (const part of row.partNumbers) {
      if (!seenParts.has(part)) {
        seenParts.set(part, row.incidentKey);
      }
    }
  }
  for (const [partNumber, incidentKey] of seenParts.entries()) {
    items.push({
      id: `part:${partNumber}`,
      kind: 'PART',
      title: `Filter part ${partNumber}`,
      subtitle: `Impacts incident ${incidentKey}`,
      keywords: `part ${partNumber} ${incidentKey}`,
      badge: 'BOM PART',
    });
  }

  const tabs: ReadonlyArray<{ id: ControlTowerTab; label: string; desc: string }> = [
    { id: 'overview', label: 'Overview & Risk Queue', desc: 'Executive KPIs and live disruption board' },
    { id: 'graph', label: 'Blast-Radius Graph', desc: 'Interactive incident lineage topology' },
    { id: 'simulator', label: 'What-If Simulator', desc: 'Alternate vendor & delay ROI modeling' },
    { id: 'audit', label: 'Audit & Health', desc: 'Telemetry, DLQ recovery & MCP status' },
  ];

  for (const tab of tabs) {
    items.push({
      id: `tab:${tab.id}`,
      kind: 'TAB',
      title: `Switch to ${tab.label}`,
      subtitle: tab.desc,
      keywords: `tab view ${tab.id} ${tab.label}`,
      ...(tab.id === activeTab ? { badge: 'ACTIVE' } : {}),
    });
  }

  items.push({
    id: 'action:refresh',
    kind: 'ACTION',
    title: 'Refresh Live Telemetry & Snapshots',
    subtitle: 'Reload KVS snapshots, BOM mappings, and system health',
    keywords: 'action refresh reload sync',
    badge: 'ACTION',
  });

  if (isSeeded) {
    items.push({
      id: 'action:reset-demo',
      kind: 'ACTION',
      title: 'Reset VoltDrive Demo Dataset',
      subtitle: 'Safely delete tracked demo KVS records (preserves production & audit logs)',
      keywords: 'action reset demo clean clear voltdrive',
      badge: 'DEMO',
    });
  } else {
    items.push({
      id: 'action:seed-demo',
      kind: 'ACTION',
      title: 'Seed VoltDrive EV Demo Dataset (1-Click)',
      subtitle: 'Populate 3 CRITICAL/HIGH/MEDIUM incidents, BOMs, vendors, and sample DLQ job',
      keywords: 'action seed demo voltdrive ev populate',
      badge: 'DEMO',
    });
  }

  return items;
}

export function filterCommandItems(
  items: ReadonlyArray<CommandPaletteItem>,
  query: string,
): CommandPaletteItem[] {
  const q = query.trim().toLowerCase();
  if (q.length === 0) {
    return [...items];
  }

  const scored: Array<{ item: CommandPaletteItem; score: number }> = [];
  for (const item of items) {
    const titleLower = item.title.toLowerCase();
    const keywordsLower = item.keywords.toLowerCase();
    const subtitleLower = item.subtitle.toLowerCase();

    let score = 0;
    if (titleLower.startsWith(q)) {
      score = 100;
    } else if (titleLower.includes(q)) {
      score = 70;
    } else if (keywordsLower.includes(q)) {
      score = 50;
    } else if (subtitleLower.includes(q)) {
      score = 30;
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
  return scored.map((entry) => entry.item);
}
