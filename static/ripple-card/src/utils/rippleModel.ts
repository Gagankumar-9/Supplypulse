import type {
  IssueRippleContextResult,
  IssueRippleRole,
  MitigationAuditLog,
  Severity,
} from '../types/rippleCard';

export interface RippleImpactRow {
  readonly id: string;
  readonly primaryKey: string;
  readonly secondaryLabel: string;
  readonly delayDays?: number;
  readonly unitsAtRisk?: number;
  readonly revenueAtRiskUsd?: number;
  readonly severity?: Severity;
  readonly dailyUnitRate?: number;
}

export interface RippleCardViewModel {
  readonly issueKey: string;
  readonly role: IssueRippleRole;
  readonly roleBadgeLabel: string;
  readonly headline: string;
  readonly highestSeverity: Severity | null;
  readonly totalUnitsAtRisk: number;
  readonly totalRevenueAtRiskUsd: number;
  readonly maxDelayDays: number;
  readonly impactedPartNumbers: string[];
  readonly impactedEpicKeys: string[];
  readonly rows: RippleImpactRow[];
  readonly canTriggerMitigation: boolean;
  readonly mitigationIncidentKey: string | null;
  readonly recentAuditLogs: MitigationAuditLog[];
}

const ROLE_LABELS: Readonly<Record<IssueRippleRole, string>> = {
  INCIDENT: 'Disruption Incident',
  EPIC: 'Impacted Factory Epic',
  SUPPLIER: 'Supplier Node',
  UNMAPPED: 'No Disruption Mapped',
};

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

function classifyExposure(revenueAtRiskUsd: number, delayDays: number): Severity {
  if (revenueAtRiskUsd >= 250_000 || delayDays >= 14) {
    return 'CRITICAL';
  }
  if (revenueAtRiskUsd >= 100_000 || delayDays >= 7) {
    return 'HIGH';
  }
  if (revenueAtRiskUsd >= 25_000 || delayDays >= 3) {
    return 'MEDIUM';
  }
  return 'LOW';
}

function pickHigherSeverity(a: Severity | null, b: Severity | null): Severity | null {
  if (!a) return b;
  if (!b) return a;
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

/**
 * Transforms raw getIssueRippleContext + getIssueAuditHistory payloads into a compact,
 * PII-safe view-model supporting all 4 roles (INCIDENT, EPIC, SUPPLIER, UNMAPPED).
 */
export function buildRippleCardViewModel(params: {
  readonly context: IssueRippleContextResult;
  readonly auditLogs: ReadonlyArray<MitigationAuditLog>;
}): RippleCardViewModel {
  const { context, auditLogs } = params;
  const roleBadgeLabel = ROLE_LABELS[context.role];

  const partSet = new Set<string>();
  const epicSet = new Set<string>();

  for (const snap of context.snapshots) {
    partSet.add(snap.value.partNumber);
  }
  for (const dep of context.bomDependencies) {
    partSet.add(dep.value.partNumber);
    epicSet.add(dep.value.epicKey);
  }
  if (context.role === 'EPIC') {
    epicSet.add(context.issueKey);
  }

  const impactedPartNumbers = [...partSet].sort();
  const impactedEpicKeys = [...epicSet].sort();

  const bomByPart = new Map<string, typeof context.bomDependencies[number]['value'][]>();
  for (const rec of context.bomDependencies) {
    const existing = bomByPart.get(rec.value.partNumber);
    if (existing) {
      existing.push(rec.value);
    } else {
      bomByPart.set(rec.value.partNumber, [rec.value]);
    }
  }

  const rows: RippleImpactRow[] = [];
  let maxDelayDays = 0;
  let computedTotalUnits = context.totalUnitsAtRisk;
  let computedTotalRev = context.totalRevenueAtRiskUsd;
  let highestSeverity: Severity | null = context.highestSeverity;

  if (context.role === 'INCIDENT') {
    for (const rec of context.snapshots) {
      const snap = rec.value;
      if (snap.delayDays > maxDelayDays) {
        maxDelayDays = snap.delayDays;
      }
      highestSeverity = pickHigherSeverity(highestSeverity, snap.severity);
      const linkedDeps = bomByPart.get(snap.partNumber) ?? [];
      const dailyUnitRate = linkedDeps.reduce((s, d) => s + d.dailyUnitRate, 0);
      const epicsLabel =
        linkedDeps.length > 0
          ? `${linkedDeps.length} epic(s): ${[...new Set(linkedDeps.map((d) => d.epicKey))].sort().join(', ')}`
          : `Computed from ${snap.incidentKey}`;

      rows.push({
        id: rec.key,
        primaryKey: snap.partNumber,
        secondaryLabel: epicsLabel,
        delayDays: snap.delayDays,
        unitsAtRisk: snap.unitsAtRisk,
        revenueAtRiskUsd: snap.revenueAtRiskUsd,
        severity: snap.severity,
        ...(dailyUnitRate > 0 ? { dailyUnitRate } : {}),
      });
    }
  } else if (context.role === 'EPIC' || context.role === 'SUPPLIER') {
    if (context.snapshots.length > 0) {
      for (const rec of context.snapshots) {
        const snap = rec.value;
        if (snap.delayDays > maxDelayDays) {
          maxDelayDays = snap.delayDays;
        }
        highestSeverity = pickHigherSeverity(highestSeverity, snap.severity);
        const linkedDeps = bomByPart.get(snap.partNumber) ?? [];
        const dailyUnitRate = linkedDeps.reduce((s, d) => s + d.dailyUnitRate, 0);

        rows.push({
          id: rec.key,
          primaryKey: snap.partNumber,
          secondaryLabel: `Upstream incident ${snap.incidentKey}`,
          delayDays: snap.delayDays,
          unitsAtRisk: snap.unitsAtRisk,
          revenueAtRiskUsd: snap.revenueAtRiskUsd,
          severity: snap.severity,
          ...(dailyUnitRate > 0 ? { dailyUnitRate } : {}),
        });
      }
      if (computedTotalUnits === 0) {
        computedTotalUnits = context.snapshots.reduce((s, r) => s + r.value.unitsAtRisk, 0);
      }
      if (computedTotalRev === 0) {
        computedTotalRev = context.snapshots.reduce(
          (s, r) => s + r.value.revenueAtRiskUsd,
          0,
        );
      }
    } else {
      for (const rec of context.bomDependencies) {
        const dep = rec.value;
        const estUnits = dep.dailyUnitRate * dep.leadTimeDays;
        const estRevenue = dep.dailyUnitRate * dep.unitMarginUsd * dep.leadTimeDays;
        const estSev = classifyExposure(estRevenue, dep.leadTimeDays);
        if (dep.leadTimeDays > maxDelayDays) {
          maxDelayDays = dep.leadTimeDays;
        }
        highestSeverity = pickHigherSeverity(highestSeverity, estSev);
        computedTotalUnits += estUnits;
        computedTotalRev += estRevenue;

        rows.push({
          id: rec.key,
          primaryKey: context.role === 'EPIC' ? dep.partNumber : `${dep.partNumber} -> ${dep.epicKey}`,
          secondaryLabel:
            context.role === 'EPIC'
              ? `Supplier ${dep.supplierKey} · ${dep.leadTimeDays}d lead`
              : `Epic ${dep.epicKey} · ${dep.leadTimeDays}d lead`,
          delayDays: dep.leadTimeDays,
          unitsAtRisk: estUnits,
          revenueAtRiskUsd: estRevenue,
          severity: estSev,
          dailyUnitRate: dep.dailyUnitRate,
        });
      }
    }
  }

  rows.sort((a, b) => {
    const revDiff = (b.revenueAtRiskUsd ?? 0) - (a.revenueAtRiskUsd ?? 0);
    if (revDiff !== 0) {
      return revDiff;
    }
    return a.primaryKey.localeCompare(b.primaryKey);
  });

  let mitigationIncidentKey: string | null = null;
  if (context.role === 'INCIDENT') {
    mitigationIncidentKey = context.issueKey;
  } else if (context.role !== 'UNMAPPED' && context.snapshots.length > 0) {
    const topSnap = [...context.snapshots].sort(
      (a, b) => b.value.revenueAtRiskUsd - a.value.revenueAtRiskUsd,
    )[0];
    mitigationIncidentKey = topSnap?.value.incidentKey ?? null;
  }

  const canTriggerMitigation =
    context.role !== 'UNMAPPED' && mitigationIncidentKey !== null;

  let headline: string;
  if (context.role === 'UNMAPPED') {
    headline = `No active supply-chain blast radius mapped to ${context.issueKey}.`;
  } else if (context.role === 'INCIDENT') {
    headline = `${impactedPartNumbers.length} BOM part(s) disrupted · ${formatUsd(computedTotalRev)} exposure across ${maxDelayDays}d.`;
  } else if (context.role === 'EPIC') {
    headline = `Assembly epic impacted by ${impactedPartNumbers.length} BOM component(s) (${formatUsd(computedTotalRev)} exposure).`;
  } else {
    headline = `Supplier feeds ${impactedPartNumbers.length} part(s) across ${impactedEpicKeys.length} Jira epic(s).`;
  }

  const recentAuditLogs: MitigationAuditLog[] = [...auditLogs]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6)
    .map((entry) => ({
      actionName: entry.actionName,
      source: entry.source,
      targetAri: entry.targetAri,
      status: entry.status,
      createdAt: entry.createdAt,
    }));

  return {
    issueKey: context.issueKey,
    role: context.role,
    roleBadgeLabel,
    headline,
    highestSeverity,
    totalUnitsAtRisk: computedTotalUnits,
    totalRevenueAtRiskUsd: computedTotalRev,
    maxDelayDays,
    impactedPartNumbers,
    impactedEpicKeys,
    rows,
    canTriggerMitigation,
    mitigationIncidentKey,
    recentAuditLogs,
  };
}

const SPACE_KEY_PATTERN = /^[A-Za-z0-9_~-]{1,40}$/;
const VENDOR_KEY_PATTERN = /^[A-Za-z0-9._-]{2,64}$/;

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
      error: 'Custom War-Room title must be 3-200 characters when provided.',
    };
  }

  return {
    valid: true,
    spaceKey,
    ...(title.length > 0 ? { title } : {}),
  };
}

export function validateVendorKeyInput(vendorKey: string): {
  readonly valid: boolean;
  readonly vendorKey?: string;
  readonly error?: string;
} {
  const trimmed = vendorKey.trim();
  if (trimmed.length === 0) {
    return { valid: true };
  }
  if (!VENDOR_KEY_PATTERN.test(trimmed)) {
    return {
      valid: false,
      error:
        'Vendor key must be 2-64 characters (letters, digits, dot, underscore, or hyphen).',
    };
  }
  return { valid: true, vendorKey: trimmed };
}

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
